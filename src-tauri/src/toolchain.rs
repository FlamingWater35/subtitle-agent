//! Resolves the media engine and keeps its optional managed copy updatable.
//!
//! Resolution order:
//! 1. an explicitly managed copy in `<app-data>/bin` (installed by the in-app updater)
//! 2. `FFMPEG_PATH` / `FFPROBE_PATH`
//! 3. the sidecar next to the executable (bundled by Tauri)
//! 4. a resource `bin/` directory
//! 5. the system PATH
//!
//! The updater writes only to the managed directory. Bundled files are immutable
//! inside a signed app bundle and remain the factory fallback.

use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{OnceLock, RwLock},
    time::Duration,
};

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};
use tokio::io::AsyncWriteExt;

#[derive(Clone, Debug)]
struct Tools {
    ffmpeg: PathBuf,
    ffprobe: PathBuf,
    source: &'static str,
    managed_dir: PathBuf,
}

static TOOLS: OnceLock<RwLock<Tools>> = OnceLock::new();

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaEngineStatus {
    pub available: bool,
    pub version: String,
    pub ffmpeg_path: String,
    pub ffprobe_path: String,
    pub source: String,
    pub managed: bool,
    pub platform: String,
    pub installed_at: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaEngineUpdateCheck {
    pub available: bool,
    pub current_version: String,
    pub latest_version: String,
    pub notes: Option<String>,
    pub platform: String,
    pub download_bytes: u64,
}

#[derive(Clone, Debug, Deserialize)]
struct UpdateFile {
    url: String,
    sha256: String,
    #[serde(default)]
    size: Option<u64>,
}

#[derive(Clone, Debug, Deserialize)]
struct PlatformUpdate {
    ffmpeg: UpdateFile,
    ffprobe: UpdateFile,
}

#[derive(Clone, Debug, Deserialize)]
struct UpdateManifest {
    version: String,
    #[serde(default)]
    notes: Option<String>,
    platforms: HashMap<String, PlatformUpdate>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct InstalledManifest {
    version: String,
    platform: String,
    installed_at_ms: u128,
    ffmpeg_sha256: String,
    ffprobe_sha256: String,
}

pub fn platform_key() -> &'static str {
    #[cfg(all(target_os = "windows", target_arch = "x86_64"))]
    {
        "windows-x86_64"
    }
    #[cfg(all(target_os = "windows", target_arch = "aarch64"))]
    {
        "windows-aarch64"
    }
    #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
    {
        "linux-x86_64"
    }
    #[cfg(all(target_os = "linux", target_arch = "aarch64"))]
    {
        "linux-aarch64"
    }
    #[cfg(all(target_os = "macos", target_arch = "x86_64"))]
    {
        "macos-x86_64"
    }
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    {
        "macos-aarch64"
    }
}

fn exe_name(name: &str) -> String {
    if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_string()
    }
}

#[allow(clippy::needless_bool)] // cfg(unix/not-unix) branches intentionally return a bool.
fn executable(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        path.metadata()
            .map(|metadata| metadata.permissions().mode() & 0o111 != 0)
            .unwrap_or(false)
    }
    #[cfg(not(unix))]
    {
        true
    }
}

fn choose(app: &AppHandle, data_dir: &Path) -> Tools {
    let managed_dir = data_dir.join("bin");
    let mut candidates: Vec<(PathBuf, PathBuf, &'static str)> = Vec::new();
    candidates.push((
        managed_dir.join(exe_name("ffmpeg")),
        managed_dir.join(exe_name("ffprobe")),
        "managed",
    ));
    if let (Ok(ffmpeg), Ok(ffprobe)) = (std::env::var("FFMPEG_PATH"), std::env::var("FFPROBE_PATH"))
    {
        candidates.push((PathBuf::from(ffmpeg), PathBuf::from(ffprobe), "env"));
    } else if let Ok(ffmpeg) = std::env::var("FFMPEG_PATH") {
        candidates.push((
            PathBuf::from(ffmpeg),
            PathBuf::from(exe_name("ffprobe")),
            "env",
        ));
    }
    if let (Ok(ffmpeg), Ok(ffprobe)) = (
        app.path().resolve_external_bin("ffmpeg"),
        app.path().resolve_external_bin("ffprobe"),
    ) {
        candidates.push((ffmpeg, ffprobe, "bundled"));
    }
    if let Ok(resources) = app.path().resource_dir() {
        candidates.push((
            resources.join("bin").join(exe_name("ffmpeg")),
            resources.join("bin").join(exe_name("ffprobe")),
            "bundled",
        ));
    }
    for (ffmpeg, ffprobe, source) in candidates {
        if executable(&ffmpeg) && executable(&ffprobe) {
            return Tools {
                ffmpeg,
                ffprobe,
                source,
                managed_dir,
            };
        }
    }
    Tools {
        ffmpeg: PathBuf::from("ffmpeg"),
        ffprobe: PathBuf::from("ffprobe"),
        source: "system",
        managed_dir,
    }
}

pub fn init(app: &AppHandle, data_dir: &Path) {
    let tools = choose(app, data_dir);
    crate::logging::log(format!(
        "toolchain: source={} ffmpeg={:?} ffprobe={:?}",
        tools.source, tools.ffmpeg, tools.ffprobe
    ));
    let lock = TOOLS.get_or_init(|| RwLock::new(tools.clone()));
    if let Ok(mut guard) = lock.write() {
        *guard = tools;
    }
}

fn current() -> Tools {
    TOOLS
        .get()
        .and_then(|lock| lock.read().ok().map(|guard| guard.clone()))
        .unwrap_or_else(|| {
            if let (Ok(ffmpeg), Ok(ffprobe)) =
                (std::env::var("FFMPEG_PATH"), std::env::var("FFPROBE_PATH"))
            {
                let ffmpeg = PathBuf::from(ffmpeg);
                let ffprobe = PathBuf::from(ffprobe);
                if ffmpeg.is_file() && ffprobe.is_file() {
                    return Tools {
                        ffmpeg,
                        ffprobe,
                        source: "env",
                        managed_dir: PathBuf::from("bin"),
                    };
                }
            }
            Tools {
                ffmpeg: PathBuf::from("ffmpeg"),
                ffprobe: PathBuf::from("ffprobe"),
                source: "system",
                managed_dir: PathBuf::from("bin"),
            }
        })
}

pub fn ffmpeg() -> PathBuf {
    current().ffmpeg
}

pub fn ffprobe() -> PathBuf {
    current().ffprobe
}

pub fn reload(app: &AppHandle, data_dir: &Path) {
    let tools = choose(app, data_dir);
    if let Some(lock) = TOOLS.get() {
        if let Ok(mut guard) = lock.write() {
            crate::logging::log(format!(
                "toolchain: reloaded source={} ffmpeg={:?}",
                tools.source, tools.ffmpeg
            ));
            *guard = tools;
        }
    }
}

fn run_version(program: &Path) -> Option<String> {
    let output = crate::media::command_for(program)
        .arg("-version")
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout);
    text.lines()
        .next()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(str::to_string)
}

fn short_version(value: &str) -> String {
    let token = value
        .split_whitespace()
        .skip_while(|part| *part != "version")
        .nth(1)
        .unwrap_or(value);
    let numeric = token
        .find(|character: char| character.is_ascii_digit())
        .map(|index| &token[index..])
        .unwrap_or(token);
    numeric
        .split(['-', '+'])
        .next()
        .unwrap_or(numeric)
        .trim()
        .to_string()
}

fn installed_manifest(data_dir: &Path) -> Option<InstalledManifest> {
    let text = std::fs::read_to_string(data_dir.join("bin").join("media-engine.json")).ok()?;
    serde_json::from_str(&text).ok()
}

pub fn status(data_dir: &Path) -> MediaEngineStatus {
    let tools = current();
    let version = run_version(&tools.ffmpeg)
        .map(|value| short_version(&value))
        .unwrap_or_else(|| "Not found".to_string());
    let manifest = installed_manifest(data_dir);
    MediaEngineStatus {
        available: version != "Not found",
        version,
        ffmpeg_path: tools.ffmpeg.to_string_lossy().to_string(),
        ffprobe_path: tools.ffprobe.to_string_lossy().to_string(),
        source: tools.source.to_string(),
        managed: tools.ffmpeg.starts_with(&tools.managed_dir),
        platform: platform_key().to_string(),
        installed_at: manifest.map(|value| value.installed_at_ms.to_string()),
    }
}

async fn read_manifest(source: &str) -> anyhow::Result<UpdateManifest> {
    let trimmed = source.trim();
    if trimmed.is_empty() {
        anyhow::bail!("Set an update manifest URL or choose a local manifest file.");
    }
    let text = if let Some(path) = trimmed.strip_prefix("file://") {
        tokio::fs::read_to_string(path).await?
    } else if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        let response = reqwest::Client::builder()
            .timeout(Duration::from_secs(30))
            .build()?
            .get(trimmed)
            .send()
            .await?
            .error_for_status()?;
        response.text().await?
    } else {
        tokio::fs::read_to_string(trimmed).await?
    };
    serde_json::from_str(&text).map_err(|error| anyhow::anyhow!("Invalid update manifest: {error}"))
}

fn update_for<'a>(
    manifest: &'a UpdateManifest,
    platform: &str,
) -> anyhow::Result<&'a PlatformUpdate> {
    manifest
        .platforms
        .get(platform)
        .ok_or_else(|| anyhow::anyhow!("This manifest does not include a build for {platform}."))
}

pub async fn check_update(
    data_dir: &Path,
    manifest_source: &str,
) -> anyhow::Result<MediaEngineUpdateCheck> {
    let manifest = read_manifest(manifest_source).await?;
    let platform = platform_key();
    let update = update_for(&manifest, platform)?;
    let current_version = status(data_dir).version;
    let download_bytes = update
        .ffmpeg
        .size
        .unwrap_or_default()
        .saturating_add(update.ffprobe.size.unwrap_or_default());
    Ok(MediaEngineUpdateCheck {
        available: short_version(&current_version) != short_version(&manifest.version),
        current_version,
        latest_version: manifest.version,
        notes: manifest.notes,
        platform: platform.to_string(),
        download_bytes,
    })
}

async fn download(
    client: &reqwest::Client,
    spec: &UpdateFile,
    destination: &Path,
) -> anyhow::Result<()> {
    if spec.sha256.len() != 64 {
        anyhow::bail!("The manifest must pin a full SHA-256 for every media engine file.");
    }
    let mut hasher = Sha256::new();
    let mut written: u64 = 0;
    if let Some(path) = spec.url.strip_prefix("file://") {
        let bytes = tokio::fs::read(path).await?;
        hasher.update(&bytes);
        written = bytes.len() as u64;
        tokio::fs::write(destination, bytes).await?;
    } else if spec.url.starts_with("http://") || spec.url.starts_with("https://") {
        let response = client.get(&spec.url).send().await?.error_for_status()?;
        let mut file = tokio::fs::File::create(destination).await?;
        let mut stream = response.bytes_stream();
        while let Some(chunk) = stream.next().await {
            let chunk = chunk?;
            written = written.saturating_add(chunk.len() as u64);
            if written > 512 * 1024 * 1024 {
                anyhow::bail!("The media engine download exceeded the 512 MB safety limit.");
            }
            hasher.update(&chunk);
            file.write_all(&chunk).await?;
        }
        file.flush().await?;
    } else {
        anyhow::bail!("Only https, http, or file URLs are accepted in an update manifest.");
    }
    if let Some(expected) = spec.size {
        if expected != 0 && expected != written {
            anyhow::bail!("Downloaded size did not match the manifest.");
        }
    }
    let actual = format!("{:x}", hasher.finalize());
    if actual != spec.sha256.to_ascii_lowercase() {
        anyhow::bail!("Checksum mismatch. The update was discarded.");
    }
    Ok(())
}

fn make_executable(path: &Path) -> anyhow::Result<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut permissions = std::fs::metadata(path)?.permissions();
        permissions.set_mode(0o755);
        std::fs::set_permissions(path, permissions)?;
    }
    #[cfg(not(unix))]
    let _ = path;
    Ok(())
}

fn replace_file(source: &Path, destination: &Path) -> anyhow::Result<()> {
    let backup = destination.with_extension("bak");
    if destination.exists() {
        let _ = std::fs::remove_file(&backup);
        std::fs::rename(destination, &backup)?;
    }
    match std::fs::rename(source, destination) {
        Ok(()) => {
            let _ = std::fs::remove_file(backup);
            Ok(())
        }
        Err(error) => {
            if backup.exists() && !destination.exists() {
                let _ = std::fs::rename(&backup, destination);
            }
            Err(error.into())
        }
    }
}

pub async fn install_update(
    app: &AppHandle,
    data_dir: &Path,
    manifest_source: &str,
) -> anyhow::Result<MediaEngineStatus> {
    let manifest = read_manifest(manifest_source).await?;
    let platform = platform_key();
    let update = update_for(&manifest, platform)?.clone();
    let dir = data_dir.join("bin");
    tokio::fs::create_dir_all(&dir).await?;
    let token = uuid::Uuid::new_v4().simple().to_string();
    let ffmpeg_tmp = dir.join(format!("ffmpeg-{token}.download"));
    let ffprobe_tmp = dir.join(format!("ffprobe-{token}.download"));

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(600))
        .build()?;
    let result = async {
        download(&client, &update.ffmpeg, &ffmpeg_tmp).await?;
        download(&client, &update.ffprobe, &ffprobe_tmp).await?;
        make_executable(&ffmpeg_tmp)?;
        make_executable(&ffprobe_tmp)?;
        if run_version(&ffmpeg_tmp).is_none() {
            anyhow::bail!("The downloaded FFmpeg binary could not run on this system.");
        }
        if run_version(&ffprobe_tmp).is_none() {
            anyhow::bail!("The downloaded FFprobe binary could not run on this system.");
        }
        replace_file(&ffmpeg_tmp, &dir.join(exe_name("ffmpeg")))?;
        replace_file(&ffprobe_tmp, &dir.join(exe_name("ffprobe")))?;
        let installed = InstalledManifest {
            version: manifest.version.clone(),
            platform: platform.to_string(),
            installed_at_ms: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|value| value.as_millis())
                .unwrap_or_default(),
            ffmpeg_sha256: update.ffmpeg.sha256.clone(),
            ffprobe_sha256: update.ffprobe.sha256.clone(),
        };
        tokio::fs::write(
            dir.join("media-engine.json"),
            serde_json::to_vec_pretty(&installed)?,
        )
        .await?;
        anyhow::Ok(())
    }
    .await;
    let _ = tokio::fs::remove_file(&ffmpeg_tmp).await;
    let _ = tokio::fs::remove_file(&ffprobe_tmp).await;
    result?;
    reload(app, data_dir);
    Ok(status(data_dir))
}

#[tauri::command]
pub fn media_engine_status(state: tauri::State<'_, crate::state::AppState>) -> MediaEngineStatus {
    status(&state.data_dir)
}

#[tauri::command]
pub async fn media_engine_check_update(
    state: tauri::State<'_, crate::state::AppState>,
    manifest_source: String,
) -> Result<MediaEngineUpdateCheck, String> {
    check_update(&state.data_dir, &manifest_source)
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn media_engine_install_update(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::state::AppState>,
    manifest_source: String,
) -> Result<MediaEngineStatus, String> {
    install_update(&app, &state.data_dir, &manifest_source)
        .await
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_path(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!("subtitle-agent-{name}-{}", uuid::Uuid::new_v4()))
    }

    #[tokio::test]
    async fn local_download_checks_size_and_sha256() {
        let source = temp_path("source");
        let destination = temp_path("download");
        tokio::fs::write(&source, b"media-engine").await.unwrap();
        let digest = format!("{:x}", Sha256::digest(b"media-engine"));
        let spec = UpdateFile {
            url: format!("file://{}", source.display()),
            sha256: digest,
            size: Some(12),
        };
        let client = reqwest::Client::new();
        download(&client, &spec, &destination).await.unwrap();
        assert_eq!(
            tokio::fs::read(&destination).await.unwrap(),
            b"media-engine"
        );
        let _ = tokio::fs::remove_file(source).await;
        let _ = tokio::fs::remove_file(destination).await;
    }

    #[tokio::test]
    async fn local_download_rejects_a_bad_checksum() {
        let source = temp_path("source");
        let destination = temp_path("download");
        tokio::fs::write(&source, b"tampered").await.unwrap();
        let spec = UpdateFile {
            url: format!("file://{}", source.display()),
            sha256: "0".repeat(64),
            size: None,
        };
        let client = reqwest::Client::new();
        assert!(download(&client, &spec, &destination).await.is_err());
        let _ = tokio::fs::remove_file(source).await;
        let _ = tokio::fs::remove_file(destination).await;
    }

    #[test]
    fn version_display_strips_the_build_suffix() {
        assert_eq!(
            short_version(
                "ffmpeg version 9.1-essentials_build-www.gyan.dev Copyright (c) 2000-2026"
            ),
            "9.1"
        );
        assert_eq!(
            short_version("ffmpeg version n9.1-34-g0cad0744d7 Copyright (c) 2000-2026"),
            "9.1"
        );
        assert_eq!(
            short_version("ffmpeg version N-129876-gaf226e2171"),
            "129876"
        );
        assert_eq!(short_version("9.1-test"), "9.1");
        assert_eq!(short_version("7.0.2"), "7.0.2");
    }

    #[test]
    fn platform_key_is_known() {
        assert!(!platform_key().is_empty());
    }

    #[test]
    fn update_requires_a_platform_entry() {
        let manifest = UpdateManifest {
            version: "1".into(),
            notes: None,
            platforms: HashMap::new(),
        };
        assert!(update_for(&manifest, "windows-x86_64").is_err());
    }
}
