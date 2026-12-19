use std::{
    io::Write,
    path::{Path, PathBuf},
    process::Command,
};

use base64::{engine::general_purpose::STANDARD, Engine};
use image::{ImageBuffer, Rgb, RgbImage};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::State;

use crate::state::AppState;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaMetadata {
    pub source_uri: String,
    pub playback_url: String,
    pub file_name: String,
    pub container: String,
    pub video_codec: String,
    pub audio_codec: String,
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub duration_ms: f64,
    pub needs_proxy_remux: bool,
    pub embedded_font_names: Vec<String>,
    pub scene_boundaries_ms: Vec<f64>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FrameRequest {
    pub r#ref: String,
    #[serde(default)]
    pub timestamps_ms: Vec<f64>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub crop_norm: Option<[f64; 4]>,
    #[serde(default)]
    pub show_coordinate_grid: bool,
    #[serde(default)]
    pub render_subtitles: bool,
    pub ass_text: Option<String>,
    pub fonts_dir: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContactSheetRequest {
    pub r#ref: String,
    pub start_ms: f64,
    pub end_ms: f64,
    pub max_frames: u32,
    pub strategy: String,
    #[serde(default)]
    pub scene_boundaries_ms: Vec<f64>,
    pub columns: Option<u32>,
    #[serde(default)]
    pub render_subtitles: bool,
    pub ass_text: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FrameImage {
    pub timestamp_ms: f64,
    pub data_url: String,
    pub width: u32,
    pub height: u32,
    pub label: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ContactSheetResult {
    pub data_url: String,
    pub width: u32,
    pub height: u32,
    pub frames: Vec<FrameImage>,
    pub generated_at_ms: f64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FrameProbeResult {
    pub timestamp_ms: f64,
    pub color_hex: String,
    pub width: u32,
    pub height: u32,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeechSegment {
    pub start_ms: f64,
    pub end_ms: f64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SceneAnalysis {
    pub scene_boundaries_ms: Vec<f64>,
    pub speech_segments: Vec<SpeechSegment>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackAsset {
    pub url: String,
    pub mime_type: String,
    pub remuxed: bool,
    pub cached: bool,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct PlaybackCapabilities {
    pub mp4_h264: bool,
    pub mp4_hevc: bool,
    #[serde(rename = "mp4Hevc10Bit")]
    pub mp4_hevc_10bit: bool,
    pub mp4_av1: bool,
    pub webm_vp8: bool,
    pub webm_vp9: bool,
    pub webm_av1: bool,
    pub audio_aac: bool,
    pub audio_mp3: bool,
    pub audio_opus: bool,
}

impl Default for PlaybackCapabilities {
    fn default() -> Self {
        Self {
            mp4_h264: true,
            mp4_hevc: false,
            mp4_hevc_10bit: false,
            mp4_av1: false,
            webm_vp8: true,
            webm_vp9: true,
            webm_av1: true,
            audio_aac: true,
            audio_mp3: true,
            audio_opus: true,
        }
    }
}

fn ffmpeg() -> PathBuf {
    crate::toolchain::ffmpeg()
}

fn ffprobe() -> PathBuf {
    crate::toolchain::ffprobe()
}

pub(crate) fn command_for(program: &Path) -> Command {
    let mut command = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    command
}

/// FFmpeg command for optional background indexing. On Windows this runs below
/// normal priority so scene detection cannot starve playback or UI decoding.
fn background_ffmpeg() -> Command {
    let mut command = command_for(&ffmpeg());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW | BELOW_NORMAL_PRIORITY_CLASS
        command.creation_flags(0x0800_4000);
    }
    command
}

pub(crate) fn probe_json(path: &Path) -> anyhow::Result<serde_json::Value> {
    let output = command_for(&ffprobe())
        .args([
            "-v",
            "error",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
        ])
        .arg(path)
        .output()
        .map_err(|error| {
            anyhow::anyhow!(
                "FFprobe is not available ({error}). Install FFmpeg or set FFPROBE_PATH."
            )
        })?;
    if !output.status.success() {
        return Err(anyhow::anyhow!(
            "FFprobe could not read this file: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    Ok(serde_json::from_slice(&output.stdout)?)
}

fn number(value: &serde_json::Value, key: &str) -> f64 {
    value
        .get(key)
        .and_then(|item| item.as_f64().or_else(|| item.as_str()?.parse::<f64>().ok()))
        .filter(|item| item.is_finite())
        .unwrap_or_default()
}

fn string(value: &serde_json::Value, key: &str) -> String {
    value
        .get(key)
        .and_then(|item| item.as_str())
        .unwrap_or_default()
        .to_string()
}

fn codec_of(probe: &serde_json::Value, kind: &str) -> String {
    probe
        .get("streams")
        .and_then(|value| value.as_array())
        .and_then(|streams| {
            streams.iter().find(|stream| {
                stream.get("codec_type").and_then(|value| value.as_str()) == Some(kind)
            })
        })
        .map(|stream| string(stream, "codec_name"))
        .unwrap_or_default()
}

fn is_ten_bit(pixel_format: &str) -> bool {
    pixel_format.contains("10")
        || pixel_format.contains("12")
        || pixel_format.starts_with("p010")
        || pixel_format.starts_with("p016")
}

fn hevc_playable(pixel_format: &str, capabilities: &PlaybackCapabilities) -> bool {
    let chroma_ok = pixel_format.is_empty()
        || pixel_format.starts_with("yuv420p")
        || pixel_format.starts_with("p010")
        || pixel_format.starts_with("p016");
    chroma_ok
        && capabilities.mp4_hevc
        && (!is_ten_bit(pixel_format) || capabilities.mp4_hevc_10bit)
}

fn audio_mp4_playable(audio: &str, capabilities: &PlaybackCapabilities) -> bool {
    match audio {
        "" => true,
        "aac" => capabilities.audio_aac,
        "mp3" => capabilities.audio_mp3,
        "opus" => capabilities.audio_opus,
        _ => false,
    }
}

fn can_copy_video_to_mp4(
    video: &str,
    pixel_format: &str,
    capabilities: &PlaybackCapabilities,
) -> bool {
    match video {
        "h264" => matches!(pixel_format, "" | "yuv420p" | "yuvj420p"),
        "hevc" => hevc_playable(pixel_format, capabilities),
        _ => false,
    }
}

fn webview_playable(
    extension: &str,
    video: &str,
    audio: &str,
    pixel_format: &str,
    capabilities: &PlaybackCapabilities,
) -> bool {
    match extension {
        "mp4" | "m4v" | "mov" => {
            let video_ok = match video {
                "h264" => {
                    capabilities.mp4_h264
                        && matches!(pixel_format, "" | "yuv420p" | "yuvj420p")
                }
                "hevc" => hevc_playable(pixel_format, capabilities),
                "av1" => capabilities.mp4_av1,
                _ => false,
            };
            video_ok && audio_mp4_playable(audio, capabilities)
        }
        "webm" => {
            let video_ok = match video {
                "vp8" => capabilities.webm_vp8,
                "vp9" => capabilities.webm_vp9,
                "av1" => capabilities.webm_av1,
                _ => false,
            };
            video_ok && matches!(audio, "" | "opus" | "vorbis")
        }
        _ => false,
    }
}

fn media_mime(extension: &str) -> &'static str {
    match extension {
        "mkv" => "video/x-matroska",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "avi" => "video/x-msvideo",
        _ => "video/mp4",
    }
}

/// Playback proxies are disposable. Keep the cache below the cap by removing the
/// least recently used files, never the file we are about to open.
fn prune_proxy_cache(directory: &Path, max_bytes: u64) {
    let Ok(entries) = std::fs::read_dir(directory) else {
        return;
    };
    let mut files: Vec<(std::time::SystemTime, u64, PathBuf)> = entries
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            if path.extension().and_then(|value| value.to_str()) != Some("mp4") {
                return None;
            }
            let metadata = entry.metadata().ok()?;
            Some((metadata.modified().ok()?, metadata.len(), path))
        })
        .collect();
    let mut total: u64 = files.iter().map(|(_, size, _)| *size).sum();
    if total <= max_bytes {
        return;
    }
    files.sort_by_key(|(modified, _, _)| *modified);
    for (_, size, path) in files {
        if total <= max_bytes {
            break;
        }
        if std::fs::remove_file(&path).is_ok() {
            total = total.saturating_sub(size);
        }
    }
}

fn register_media(state: &AppState, path: &Path, mime: &str) -> String {
    let id = uuid::Uuid::new_v4().to_string();
    state
        .registry
        .insert_media(id.clone(), path.to_path_buf(), mime.to_string());
    format!(
        "{}/stream/{}/{}",
        state.server.base_url, state.server.token, id
    )
}

#[tauri::command]
pub async fn media_prepare_playback(
    state: State<'_, AppState>,
    r#ref: String,
    capabilities: Option<PlaybackCapabilities>,
) -> Result<PlaybackAsset, String> {
    let capabilities = capabilities.unwrap_or_default();
    let path = state.path_of(&r#ref).map_err(|error| error.to_string())?;
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let cache_dir = state.cache_dir.clone();
    let probe_path = path.clone();
    let probe = tauri::async_runtime::spawn_blocking(move || probe_json(&probe_path))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())?;
    let video = codec_of(&probe, "video");
    let audio = codec_of(&probe, "audio");
    let pixel_format = probe
        .get("streams")
        .and_then(|value| value.as_array())
        .and_then(|streams| {
            streams.iter().find(|stream| {
                stream.get("codec_type").and_then(|value| value.as_str()) == Some("video")
            })
        })
        .map(|stream| string(stream, "pix_fmt"))
        .unwrap_or_default();
    if webview_playable(&extension, &video, &audio, &pixel_format, &capabilities) {
        return Ok(PlaybackAsset {
            url: register_media(&state, &path, media_mime(&extension)),
            mime_type: media_mime(&extension).to_string(),
            remuxed: false,
            cached: false,
        });
    }

    let metadata = std::fs::metadata(&path).map_err(|error| error.to_string())?;
    let modified = metadata
        .modified()
        .ok()
        .and_then(|value| value.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|value| value.as_millis())
        .unwrap_or_default();
    let video_copy = can_copy_video_to_mp4(&video, &pixel_format, &capabilities);
    let audio_copy = audio_mp4_playable(&audio, &capabilities);
    let plan = format!(
        "v2:{}:{}:{}:{}:{}",
        video, audio, pixel_format, video_copy, audio_copy
    );
    let digest = Sha256::digest(
        format!("{}:{}:{modified}:{plan}", path.display(), metadata.len()).as_bytes(),
    );
    let key = format!("{:x}", digest);
    let proxy_dir = cache_dir.join("proxy");
    std::fs::create_dir_all(&proxy_dir).map_err(|error| error.to_string())?;
    prune_proxy_cache(&proxy_dir, 1_500_000_000);
    let output = proxy_dir.join(format!("{}.mp4", &key[..24]));
    let partial = proxy_dir.join(format!("{}.partial", &key[..24]));
    let cached = output.is_file();
    if !cached {
        let source = path.clone();
        let target = output.clone();
        let partial_path = partial.clone();
        let _ = std::fs::remove_file(&partial);
        let hevc_copy = video == "hevc";
        tauri::async_runtime::spawn_blocking(move || -> anyhow::Result<()> {
            let mut command = command_for(&ffmpeg());
            command
                .args(["-hide_banner", "-loglevel", "error", "-y", "-i"])
                .arg(&source)
                .args(["-map", "0:v:0", "-map", "0:a:0?", "-sn", "-dn"]);
            if video_copy {
                command.args(["-c:v", "copy"]);
                if hevc_copy {
                    command.args(["-tag:v", "hvc1"]);
                }
            } else {
                command.args([
                    "-vf", "scale='min(1920,iw)':-2",
                    "-c:v", "libx264", "-preset", "ultrafast", "-crf", "23", "-pix_fmt", "yuv420p",
                ]);
            }
            if audio_copy {
                command.args(["-c:a", "copy"]);
            } else {
                command.args(["-c:a", "aac", "-b:a", "192k"]);
            }
            let output = command
                .args(["-movflags", "+faststart", "-f", "mp4"])
                .arg(&partial_path)
                .output()
                .map_err(|error| anyhow::anyhow!("FFmpeg is not available: {error}"))?;
            if !output.status.success() {
                let _ = std::fs::remove_file(&partial_path);
                let detail = String::from_utf8_lossy(&output.stderr);
                let tail: String = detail
                    .chars()
                    .rev()
                    .take(600)
                    .collect::<String>()
                    .chars()
                    .rev()
                    .collect();
                anyhow::bail!(
                    "FFmpeg could not prepare this file for playback: {}",
                    tail.trim()
                );
            }
            // Publish the proxy only after FFmpeg exits successfully so a
            // cancelled or crashed transcode can never become a cached video.
            std::fs::rename(&partial_path, &target)?;
            Ok(())
        })
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())?;
    }
    Ok(PlaybackAsset {
        url: register_media(&state, &output, "video/mp4"),
        mime_type: "video/mp4".to_string(),
        remuxed: true,
        cached,
    })
}

#[tauri::command]
pub async fn media_probe(state: State<'_, AppState>, r#ref: String) -> Result<MediaMetadata, String> {
    let path = state.path_of(&r#ref).map_err(|error| error.to_string())?;
    let probe_path = path.clone();
    let probe = tauri::async_runtime::spawn_blocking(move || probe_json(&probe_path))
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())?;
    let streams = probe
        .get("streams")
        .and_then(|value| value.as_array())
        .cloned()
        .unwrap_or_default();
    let video = streams
        .iter()
        .find(|stream| stream.get("codec_type").and_then(|value| value.as_str()) == Some("video"));
    let audio = streams
        .iter()
        .find(|stream| stream.get("codec_type").and_then(|value| value.as_str()) == Some("audio"));
    let format = probe.get("format").cloned().unwrap_or_default();
    let container = string(&format, "format_name");
    let duration_ms = number(&format, "duration") * 1000.0;
    let width = video
        .map(|value| number(value, "width") as u32)
        .unwrap_or(0);
    let height = video
        .map(|value| number(value, "height") as u32)
        .unwrap_or(0);
    let rate = video
        .map(|value| string(value, "avg_frame_rate"))
        .unwrap_or_default();
    let fps = rate
        .split_once('/')
        .and_then(|(left, right)| {
            let numerator = left.parse::<f64>().ok()?;
            let denominator = right.parse::<f64>().ok()?;
            (denominator > 0.0).then_some(numerator / denominator)
        })
        .unwrap_or(0.0);
    let video_codec = video
        .map(|value| string(value, "codec_name"))
        .unwrap_or_default();
    let audio_codec = audio
        .map(|value| string(value, "codec_name"))
        .unwrap_or_default();
    let embedded_font_names = streams
        .iter()
        .filter(|stream| {
            stream.get("codec_type").and_then(|value| value.as_str()) == Some("attachment")
        })
        .filter_map(|stream| {
            stream
                .get("tags")
                .and_then(|tags| tags.get("filename"))
                .and_then(|value| value.as_str())
                .map(ToOwned::to_owned)
        })
        .collect();

    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let mime = media_mime(&extension);
    let playback_url = register_media(&state, &path, mime);
    let pixel_format = video
        .map(|value| string(value, "pix_fmt"))
        .unwrap_or_default();
    let needs_proxy_remux =
        !webview_playable(
            &extension,
            &video_codec,
            &audio_codec,
            &pixel_format,
            &PlaybackCapabilities::default(),
        );

    Ok(MediaMetadata {
        source_uri: path.to_string_lossy().to_string(),
        playback_url,
        file_name: path
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or("Untitled")
            .to_string(),
        container,
        video_codec,
        audio_codec,
        width,
        height,
        fps,
        duration_ms,
        needs_proxy_remux,
        embedded_font_names,
        scene_boundaries_ms: Vec::new(),
    })
}

/// Builds the FFmpeg crop filter for a normalized `[x, y, width, height]` rectangle.
///
/// FFmpeg's crop option order is `w:h:x:y`, while the public port uses
/// `[x, y, w, h]`. Keeping this translation in one helper prevents the two from
/// being mixed up, and clamping keeps an out-of-range model request from turning
/// into a zero-sized or oversized crop that aborts the frame extraction.
fn crop_filter(crop_norm: Option<[f64; 4]>) -> anyhow::Result<Option<String>> {
    let Some(crop) = crop_norm else {
        return Ok(None);
    };
    if crop.iter().any(|value| !value.is_finite()) {
        anyhow::bail!("crop_norm must contain four finite numbers [x, y, width, height].");
    }
    let [x, y, width, height] = crop;
    if width <= 0.0 || height <= 0.0 {
        anyhow::bail!("crop_norm width and height must be greater than zero.");
    }
    let width = width.clamp(0.001, 1.0);
    let height = height.clamp(0.001, 1.0);
    let x = x.clamp(0.0, 1.0 - width);
    let y = y.clamp(0.0, 1.0 - height);
    Ok(Some(format!(
        "crop=w=iw*{width:.6}:h=ih*{height:.6}:x=iw*{x:.6}:y=ih*{y:.6}"
    )))
}

fn subtitle_filter(
    request: &FrameRequest,
    work_dir: &Path,
) -> anyhow::Result<(String, Option<PathBuf>)> {
    let mut filters = Vec::new();
    let mut ass_path = None;
    // Render subtitles and the coordinate grid in source (PlayRes) space first,
    // then crop and scale. That way a cropped verification frame shows exactly
    // what the full composited frame shows in that region.
    if request.render_subtitles {
        if let Some(ass) = &request.ass_text {
            let path = work_dir.join(format!("burn-{}.ass", uuid::Uuid::new_v4()));
            std::fs::write(&path, ass)?;
            // extract_single runs FFmpeg with work_dir as cwd; a relative filename
            // avoids a Windows drive colon being parsed as a filter option separator.
            let file_name = path
                .file_name()
                .and_then(|value| value.to_str())
                .unwrap_or("burn.ass");
            let mut value = format!("ass={file_name}");
            if let Some(fonts) = &request.fonts_dir {
                // Prefer a path relative to the working directory. If the font
                // directory is outside it, escape the Windows drive colon so the
                // filter parser does not read it as another option.
                let fonts = Path::new(fonts);
                let relative = fonts.strip_prefix(work_dir).ok();
                let directory = relative
                    .map(|value| value.to_string_lossy().replace('\\', "/"))
                    .unwrap_or_else(|| {
                        fonts
                            .to_string_lossy()
                            .replace('\\', "/")
                            .replace(':', "\\:")
                    });
                if !directory.is_empty() {
                    value.push_str(&format!(":fontsdir={directory}"));
                }
            }
            filters.push(value);
            ass_path = Some(path);
        }
    }
    if request.show_coordinate_grid {
        filters.push("drawgrid=w=iw/10:h=ih/10:t=1:c=yellow@0.5".to_string());
    }
    if let Some(crop) = crop_filter(request.crop_norm)? {
        filters.push(crop);
    }
    if let (Some(width), Some(height)) = (request.width, request.height) {
        if width > 0 && height > 0 {
            filters.push(format!(
                "scale={width}:{height}:force_original_aspect_ratio=decrease"
            ));
        }
    }
    Ok((filters.join(","), ass_path))
}

fn extract_single(
    source: &Path,
    timestamp_ms: f64,
    filters: &str,
    work_dir: &Path,
) -> anyhow::Result<(Vec<u8>, u32, u32)> {
    let output_path = work_dir.join(format!("frame-{}.png", uuid::Uuid::new_v4()));
    let seconds = (timestamp_ms / 1000.0).max(0.0);
    let mut args: Vec<String> = vec![
        "-hide_banner".into(),
        "-loglevel".into(),
        "error".into(),
        "-ss".into(),
        format!("{seconds:.3}"),
        "-i".into(),
        source.to_string_lossy().to_string(),
        "-frames:v".into(),
        "1".into(),
    ];
    let effective_filters = if filters.contains("ass=") {
        // -ss before -i resets the timeline; shift it back so libass selects the
        // subtitle event that exists at the requested source timestamp.
        format!("setpts=PTS+{seconds:.3}/TB,{filters}")
    } else {
        filters.to_string()
    };
    if !effective_filters.is_empty() {
        args.push("-vf".into());
        args.push(effective_filters);
    }
    args.push("-y".into());
    args.push(output_path.to_string_lossy().to_string());
    let output = command_for(&ffmpeg())
        .current_dir(work_dir)
        .args(&args)
        .output()
        .map_err(|error| anyhow::anyhow!("FFmpeg is not available ({error})."))?;
    if !output.status.success() {
        return Err(anyhow::anyhow!(
            "FFmpeg could not extract a frame: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    let bytes = std::fs::read(&output_path)?;
    let image = image::load_from_memory(&bytes)?;
    let (width, height) = (image.width(), image.height());
    let _ = std::fs::remove_file(&output_path);
    Ok((bytes, width, height))
}

fn data_url(bytes: &[u8]) -> String {
    format!("data:image/png;base64,{}", STANDARD.encode(bytes))
}

fn encode_jpeg(bytes: &[u8], quality: u8) -> anyhow::Result<Vec<u8>> {
    let image = image::load_from_memory(bytes)?.to_rgb8();
    let mut jpeg = Vec::new();
    let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, quality);
    encoder.encode_image(&image)?;
    Ok(jpeg)
}

fn label(ms: f64) -> String {
    let total_ms = ms.max(0.0).round() as i64;
    let millis = total_ms % 1000;
    let seconds = (total_ms / 1000) % 60;
    let minutes = (total_ms / 60_000) % 60;
    let hours = total_ms / 3_600_000;
    format!("{hours:02}:{minutes:02}:{seconds:02}.{millis:03}")
}

#[tauri::command]
pub async fn extract_frames(
    state: State<'_, AppState>,
    request: FrameRequest,
) -> Result<Vec<FrameImage>, String> {
    let source = state
        .path_of(&request.r#ref)
        .map_err(|error| error.to_string())?;
    let work = state.data_dir.join("cache");
    // Frame extraction decodes video, runs FFmpeg and encodes JPEGs. Keep it off
    // the Tauri main thread so the workspace stays responsive while the agent inspects.
    tauri::async_runtime::spawn_blocking(move || {
        let (filters, ass_path) =
            subtitle_filter(&request, &work).map_err(|error| error.to_string())?;
        let mut frames = Vec::new();
        for timestamp in &request.timestamps_ms {
            let (bytes, width, height) = extract_single(&source, *timestamp, &filters, &work)
                .map_err(|error| error.to_string())?;
            // Frames sent to a vision model are capped by the caller. Re-encode as
            // JPEG so a full-resolution PNG does not bloat every follow-up request.
            let jpeg = encode_jpeg(&bytes, 85).map_err(|error| error.to_string())?;
            frames.push(FrameImage {
                timestamp_ms: *timestamp,
                data_url: format!("data:image/jpeg;base64,{}", STANDARD.encode(&jpeg)),
                width,
                height,
                label: label(*timestamp),
            });
        }
        if let Some(path) = ass_path {
            let _ = std::fs::remove_file(path);
        }
        Ok(frames)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn create_contact_sheet(
    state: State<'_, AppState>,
    request: ContactSheetRequest,
) -> Result<ContactSheetResult, String> {
    let source = state
        .path_of(&request.r#ref)
        .map_err(|error| error.to_string())?;
    let work = state.data_dir.join("cache");
    // Building a contact sheet runs FFmpeg once per tile plus image compositing.
    // Offload the full pass so the UI thread is never blocked during a tool call.
    tauri::async_runtime::spawn_blocking(move || {
        let count = request.max_frames.clamp(4, 12) as usize;
        let columns = request.columns.unwrap_or(3).clamp(2, 4) as usize;
        let rows = count.div_ceil(columns);
        let timestamps = choose_timestamps(&request, count);
        let frame_request = FrameRequest {
            r#ref: request.r#ref.clone(),
            timestamps_ms: timestamps.clone(),
            width: Some(426),
            height: Some(240),
            crop_norm: None,
            show_coordinate_grid: false,
            render_subtitles: request.render_subtitles,
            ass_text: request.ass_text.clone(),
            fonts_dir: None,
        };
        let (filters, ass_path) =
            subtitle_filter(&frame_request, &work).map_err(|error| error.to_string())?;
        let tile_width = 426u32;
        let tile_height = 240u32;
        let mut sheet: RgbImage = ImageBuffer::from_pixel(
            tile_width * columns as u32,
            tile_height * rows as u32,
            Rgb([8, 10, 14]),
        );
        let mut frames = Vec::new();
        for (index, timestamp) in timestamps.iter().enumerate() {
            let (bytes, width, height) = extract_single(&source, *timestamp, &filters, &work)
                .map_err(|error| error.to_string())?;
            let decoded = image::load_from_memory(&bytes).map_err(|error| error.to_string())?;
            let thumbnail = decoded.resize_exact(
                tile_width,
                tile_height,
                image::imageops::FilterType::Triangle,
            );
            let rgb = thumbnail.to_rgb8();
            let column = (index % columns) as u32;
            let row = (index / columns) as u32;
            image::imageops::overlay(
                &mut sheet,
                &rgb,
                (column * tile_width) as i64,
                (row * tile_height) as i64,
            );
            frames.push(FrameImage {
                timestamp_ms: *timestamp,
                data_url: data_url(&bytes),
                width,
                height,
                label: label(*timestamp),
            });
        }
        if let Some(path) = ass_path {
            let _ = std::fs::remove_file(path);
        }
        let mut jpeg = Vec::new();
        let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 82);
        encoder
            .encode_image(&image::DynamicImage::ImageRgb8(sheet))
            .map_err(|error| error.to_string())?;
        let _ = rows;
        Ok(ContactSheetResult {
            data_url: format!("data:image/jpeg;base64,{}", STANDARD.encode(&jpeg)),
            width: tile_width * columns as u32,
            height: tile_height * rows as u32,
            frames,
            generated_at_ms: crate::state::now_ms() as f64,
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

fn choose_timestamps(request: &ContactSheetRequest, count: usize) -> Vec<f64> {
    let start = request.start_ms.max(0.0);
    let end = request.end_ms.max(start + 1.0);
    if request.strategy == "scene_changes" {
        let mut candidates: Vec<f64> = request
            .scene_boundaries_ms
            .iter()
            .copied()
            .filter(|value| *value >= start && *value <= end)
            .collect();
        if candidates.len() < count {
            for index in 0..count {
                candidates.push(start + (end - start) * index as f64 / count.max(1) as f64);
            }
        }
        candidates.sort_by(|a, b| a.total_cmp(b));
        candidates.dedup_by(|a, b| (*a - *b).abs() < 1.0);
        if candidates.len() > count {
            let step = candidates.len() as f64 / count as f64;
            candidates = (0..count)
                .map(|index| candidates[(index as f64 * step) as usize])
                .collect();
        }
        return candidates;
    }
    (0..count)
        .map(|index| start + (end - start) * (index as f64 + 0.5) / count as f64)
        .collect()
}

#[tauri::command]
pub async fn analyze_scenes(
    state: State<'_, AppState>,
    r#ref: String,
) -> Result<SceneAnalysis, String> {
    let source = state.path_of(&r#ref).map_err(|error| error.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let output = background_ffmpeg()
            .args([
                "-hide_banner",
                "-nostats",
                "-threads",
                "2",
                "-filter_threads",
                "1",
                "-i",
                &source.to_string_lossy(),
                "-vf",
                "select='gt(scene,0.3)',metadata=print",
                "-an",
                "-f",
                "null",
                "-",
            ])
            .output()
            .map_err(|error| format!("FFmpeg is not available: {error}"))?;
        let stderr = String::from_utf8_lossy(&output.stderr);
        let mut scenes = Vec::new();
        for line in stderr.lines() {
            if let Some(rest) = line.split("pts_time:").nth(1) {
                if let Ok(value) = rest.trim().parse::<f64>() {
                    scenes.push(value * 1000.0);
                }
            }
        }
        scenes.sort_by(|a, b| a.total_cmp(b));
        scenes.dedup_by(|a, b| (*a - *b).abs() < 1.0);

        let silence = background_ffmpeg()
            .args([
                "-hide_banner",
                "-nostats",
                "-threads",
                "1",
                "-i",
                &source.to_string_lossy(),
                "-af",
                "silencedetect=n=-35dB:d=0.6",
                "-vn",
                "-f",
                "null",
                "-",
            ])
            .output()
            .map_err(|error| format!("FFmpeg is not available: {error}"))?;
        let silence_text = String::from_utf8_lossy(&silence.stderr);
        let duration_ms = probe_json(&source)
            .ok()
            .and_then(|probe| {
                let format = probe.get("format")?;
                let value = number(format, "duration") * 1000.0;
                (value.is_finite() && value > 0.0).then_some(value)
            })
            .unwrap_or(0.0);
        let speech = parse_speech_segments(&silence_text, duration_ms);
        Ok(SceneAnalysis {
            scene_boundaries_ms: scenes,
            speech_segments: speech,
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

/// Converts FFmpeg `silencedetect` output into speech/audio activity ranges.
/// Ranges shorter than 120 ms are dropped while short silences are preserved.
fn parse_speech_segments(stderr: &str, duration_ms: f64) -> Vec<SpeechSegment> {
    let mut speech = Vec::new();
    let mut cursor = 0.0_f64;
    let mut in_silence = false;
    for line in stderr.lines() {
        if let Some(rest) = line.split("silence_start:").nth(1) {
            let start_ms = rest
                .split_whitespace()
                .next()
                .and_then(|value| value.parse::<f64>().ok())
                .map(|value| value * 1000.0)
                .unwrap_or(cursor)
                .max(cursor);
            if start_ms > cursor + 120.0 {
                speech.push(SpeechSegment {
                    start_ms: cursor,
                    end_ms: start_ms,
                });
            }
            cursor = start_ms;
            in_silence = true;
        }
        if let Some(rest) = line.split("silence_end:").nth(1) {
            if let Some(value) = rest
                .split_whitespace()
                .next()
                .and_then(|value| value.parse::<f64>().ok())
            {
                cursor = (value * 1000.0).max(cursor);
                in_silence = false;
            }
        }
    }
    if !in_silence && duration_ms > cursor + 120.0 {
        speech.push(SpeechSegment {
            start_ms: cursor,
            end_ms: duration_ms,
        });
    }
    speech
}

#[tauri::command]
pub async fn extract_waveform(
    state: State<'_, AppState>,
    r#ref: String,
    samples_per_second: Option<u32>,
) -> Result<Vec<f64>, String> {
    let source = state.path_of(&r#ref).map_err(|error| error.to_string())?;
    let rate = samples_per_second.unwrap_or(12).clamp(2, 120) as usize;
    tauri::async_runtime::spawn_blocking(move || {
        let output = background_ffmpeg()
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-nostats",
                "-threads",
                "2",
                "-i",
                &source.to_string_lossy(),
                "-vn",
                "-ac",
                "1",
                "-ar",
                "8000",
                "-f",
                "s16le",
                "-",
            ])
            .output()
            .map_err(|error| format!("FFmpeg is not available: {error}"))?;
        if !output.status.success() {
            return Err(format!(
                "Could not extract audio: {}",
                String::from_utf8_lossy(&output.stderr).trim()
            ));
        }
        let samples: Vec<i16> = output
            .stdout
            .chunks_exact(2)
            .map(|pair| i16::from_le_bytes([pair[0], pair[1]]))
            .collect();
        let bucket = (8000 / rate).max(1);
        let mut peaks = Vec::new();
        for chunk in samples.chunks(bucket) {
            let peak = chunk
                .iter()
                .map(|sample| (*sample as f64).abs() / 32768.0)
                .fold(0.0_f64, f64::max)
                .min(1.0);
            peaks.push((peak * 1000.0).round() / 1000.0);
        }
        Ok(peaks)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn burn_in_frame(
    state: State<'_, AppState>,
    request: FrameRequest,
) -> Result<Option<FrameImage>, String> {
    let source = state
        .path_of(&request.r#ref)
        .map_err(|error| error.to_string())?;
    let Some(ass) = request.ass_text.clone() else {
        return Ok(None);
    };
    let timestamp = request.timestamps_ms.first().copied().unwrap_or(0.0);
    let work = state.data_dir.join("cache");
    tauri::async_runtime::spawn_blocking(move || {
        let ass_path = work.join(format!("verify-{}.ass", uuid::Uuid::new_v4()));
        std::fs::write(&ass_path, ass).map_err(|error| error.to_string())?;
        let filters = format!("ass={}", ass_path.to_string_lossy().replace('\\', "/"));
        let result = extract_single(&source, timestamp, &filters, &work);
        let _ = std::fs::remove_file(&ass_path);
        let (bytes, width, height) = result.map_err(|error| error.to_string())?;
        Ok(Some(FrameImage {
            timestamp_ms: timestamp,
            data_url: data_url(&bytes),
            width,
            height,
            label: label(timestamp),
        }))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn sample_color(
    state: State<'_, AppState>,
    r#ref: String,
    timestamp_ms: f64,
    x: u32,
    y: u32,
) -> Result<FrameProbeResult, String> {
    let source = state.path_of(&r#ref).map_err(|error| error.to_string())?;
    let work = state.data_dir.join("cache");
    tauri::async_runtime::spawn_blocking(move || {
        let (bytes, width, height) =
            extract_single(&source, timestamp_ms, "", &work).map_err(|error| error.to_string())?;
        let image = image::load_from_memory(&bytes)
            .map_err(|error| error.to_string())?
            .to_rgba8();
        let pixel = image.get_pixel(
            x.min(width.saturating_sub(1)),
            y.min(height.saturating_sub(1)),
        );
        let [red, green, blue, _] = pixel.0;
        Ok(FrameProbeResult {
            timestamp_ms,
            color_hex: format!("#{red:02X}{green:02X}{blue:02X}"),
            width,
            height,
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[allow(dead_code)]
fn write_temp(path: &Path, bytes: &[u8]) -> anyhow::Result<()> {
    let mut file = std::fs::File::create(path)?;
    file.write_all(bytes)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{
        can_copy_video_to_mp4, command_for, crop_filter, encode_jpeg, extract_single, ffmpeg,
        parse_speech_segments, subtitle_filter, webview_playable, FrameRequest,
        PlaybackCapabilities,
    };

    fn modern_webview() -> PlaybackCapabilities {
        PlaybackCapabilities {
            mp4_h264: true,
            mp4_hevc: true,
            mp4_hevc_10bit: true,
            mp4_av1: true,
            webm_vp8: true,
            webm_vp9: true,
            webm_av1: true,
            audio_aac: true,
            audio_mp3: true,
            audio_opus: true,
        }
    }

    #[test]
    fn webview_accepts_only_web_safe_codecs() {
        let caps = modern_webview();
        assert!(webview_playable("mp4", "h264", "aac", "yuv420p", &caps));
        assert!(webview_playable("mov", "h264", "mp3", "yuvj420p", &caps));
        assert!(webview_playable("webm", "vp9", "opus", "yuv420p10le", &caps));
        assert!(webview_playable("webm", "av1", "", "yuv420p10le", &caps));
        assert!(webview_playable("mp4", "hevc", "aac", "yuv420p10le", &caps));
    }

    #[test]
    fn webview_rejects_matroska_and_hevc() {
        let caps = modern_webview();
        let old_caps = PlaybackCapabilities::default();
        assert!(!webview_playable("mkv", "h264", "aac", "yuv420p", &caps));
        assert!(!webview_playable("mp4", "hevc", "aac", "yuv420p", &old_caps));
        assert!(!webview_playable("mp4", "h264", "ac3", "yuv420p", &caps));
        assert!(!webview_playable("mp4", "h264", "aac", "yuv420p10le", &caps));
        assert!(!webview_playable("avi", "mpeg4", "mp3", "yuv420p", &caps));
        assert!(!webview_playable("mp4", "hevc", "aac", "yuv422p10le", &caps));
        assert!(!webview_playable(
            "mp4",
            "hevc",
            "aac",
            "yuv420p10le",
            &PlaybackCapabilities {
                mp4_hevc: true,
                mp4_hevc_10bit: false,
                ..modern_webview()
            }
        ));
    }

    #[test]
    fn remuxes_supported_hevc_but_transcodes_unsupported_10bit_or_chroma() {
        let caps = modern_webview();
        assert!(can_copy_video_to_mp4("hevc", "yuv420p10le", &caps));
        assert!(can_copy_video_to_mp4("h264", "yuv420p", &caps));
        assert!(!can_copy_video_to_mp4("hevc", "yuv420p10le", &PlaybackCapabilities::default()));
        assert!(!can_copy_video_to_mp4(
            "hevc",
            "yuv420p10le",
            &PlaybackCapabilities {
                mp4_hevc: true,
                mp4_hevc_10bit: false,
                ..modern_webview()
            }
        ));
        assert!(!can_copy_video_to_mp4("hevc", "yuv422p10le", &caps));
    }

    #[test]
    fn playback_capabilities_deserialize_from_camel_case() {
        let caps: PlaybackCapabilities = serde_json::from_str(
            r#"{"mp4Hevc":true,"mp4Hevc10Bit":true,"webmVp9":false}"#,
        )
        .unwrap();
        assert!(caps.mp4_hevc);
        assert!(caps.mp4_hevc_10bit);
        assert!(caps.mp4_h264);
        assert!(!caps.webm_vp9);
    }

    #[test]
    fn speech_segments_include_trailing_audio_and_full_speech() {
        let segmented = parse_speech_segments(
            "silence_start: 1.0\nsilence_end: 2.0 | silence_duration: 1.0\nsilence_start: 4.0\nsilence_end: 5.0\n",
            8_000.0,
        );
        assert_eq!(segmented.len(), 3);
        assert!((segmented[0].end_ms - 1_000.0).abs() < 0.1);
        assert!((segmented[1].start_ms - 2_000.0).abs() < 0.1);
        assert!((segmented[1].end_ms - 4_000.0).abs() < 0.1);
        assert!((segmented[2].start_ms - 5_000.0).abs() < 0.1);
        assert!((segmented[2].end_ms - 8_000.0).abs() < 0.1);

        let continuous = parse_speech_segments("", 5_000.0);
        assert_eq!(continuous.len(), 1);
        assert!((continuous[0].start_ms).abs() < 0.1);
        assert!((continuous[0].end_ms - 5_000.0).abs() < 0.1);

        let trailing_silence = parse_speech_segments("silence_start: 2.5\n", 5_000.0);
        assert_eq!(trailing_silence.len(), 1);
        assert!((trailing_silence[0].end_ms - 2_500.0).abs() < 0.1);
    }

    #[test]
    fn reencoded_frames_are_jpeg() {
        let image = image::RgbImage::from_pixel(2, 2, image::Rgb([20, 40, 60]));
        let mut png = Vec::new();
        image
            .write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)
            .unwrap();
        let jpeg = encode_jpeg(&png, 85).unwrap();
        assert_eq!(&jpeg[..2], &[0xFF, 0xD8]);
    }

    #[test]
    fn crop_filter_maps_normalized_rect_to_ffmpeg_width_height_x_y() {
        let filter = crop_filter(Some([0.25, 0.5, 0.5, 0.25]))
            .unwrap()
            .unwrap();
        assert_eq!(
            filter,
            "crop=w=iw*0.500000:h=ih*0.250000:x=iw*0.250000:y=ih*0.500000"
        );
    }

    #[test]
    fn crop_filter_clamps_rectangles_inside_the_frame() {
        let filter = crop_filter(Some([0.9, 0.9, 0.5, 0.5]))
            .unwrap()
            .unwrap();
        assert_eq!(
            filter,
            "crop=w=iw*0.500000:h=ih*0.500000:x=iw*0.500000:y=ih*0.500000"
        );

        let filter = crop_filter(Some([-0.2, -1.0, 1.0, 2.0]))
            .unwrap()
            .unwrap();
        assert_eq!(
            filter,
            "crop=w=iw*1.000000:h=ih*1.000000:x=iw*0.000000:y=ih*0.000000"
        );
    }

    #[test]
    fn crop_filter_rejects_empty_or_non_finite_rectangles() {
        assert!(crop_filter(Some([0.0, 0.0, 0.0, 0.5])).is_err());
        assert!(crop_filter(Some([0.0, 0.0, 0.5, -0.1])).is_err());
        assert!(crop_filter(Some([f64::NAN, 0.0, 0.5, 0.5])).is_err());
        assert_eq!(crop_filter(None).unwrap(), None);
    }

    #[test]
    fn subtitle_filter_draws_and_renders_before_crop_and_scale() {
        let request = FrameRequest {
            r#ref: "test".into(),
            timestamps_ms: vec![0.0],
            width: Some(640),
            height: Some(360),
            crop_norm: Some([0.25, 0.25, 0.5, 0.25]),
            show_coordinate_grid: true,
            render_subtitles: true,
            ass_text: Some("[Script Info]\n".into()),
            fonts_dir: None,
        };
        let work = std::env::temp_dir().join(format!("subtitle-agent-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&work).unwrap();
        let (filters, ass_path) = subtitle_filter(&request, &work).unwrap();
        assert!(ass_path.is_some());
        let ass_index = filters.find("ass=").unwrap();
        let grid_index = filters.find("drawgrid=").unwrap();
        let crop_index = filters.find("crop=").unwrap();
        let scale_index = filters.find("scale=").unwrap();
        assert!(ass_index < grid_index && grid_index < crop_index && crop_index < scale_index);
        assert!(filters.contains("crop=w=iw*0.500000:h=ih*0.250000:x=iw*0.250000:y=ih*0.250000"));
        if let Some(path) = ass_path {
            let _ = std::fs::remove_file(path);
        }
        let _ = std::fs::remove_dir(work);
    }

    #[test]
    fn extract_single_crops_and_scales_real_frames() {
        // Opt in by pointing FFMPEG_PATH/FFPROBE_PATH at a real engine. CI without
        // the sidecar still exercises the pure filter tests above.
        let Some(ffmpeg_path) = std::env::var_os("FFMPEG_PATH") else {
            eprintln!("skipped: set FFMPEG_PATH and FFPROBE_PATH to run real frame extraction");
            return;
        };
        if !std::path::Path::new(&ffmpeg_path).is_file() {
            eprintln!("skipped: FFMPEG_PATH is not a file");
            return;
        }
        let work = std::env::temp_dir().join(format!(
            "subtitle-agent-crop-test-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&work).unwrap();
        let source = work.join("source.mp4");
        let status = command_for(&ffmpeg())
            .args([
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "lavfi",
                "-i",
                "testsrc2=size=1280x720:rate=25:duration=2",
                "-pix_fmt",
                "yuv420p",
                "-c:v",
                "mpeg4",
                "-q:v",
                "2",
                "-y",
            ])
            .arg(&source)
            .status()
            .unwrap();
        assert!(status.success(), "could not generate a test video");

        // The normalized rect [x, y, width, height] must become w:h:x:y. This is
        // the shape from the original failure: width derived from x, height from y.
        let crop = crop_filter(Some([0.25, 0.25, 0.5, 0.5]))
            .unwrap()
            .unwrap();
        let (_, width, height) = extract_single(&source, 500.0, &crop, &work).unwrap();
        assert_eq!((width, height), (640, 360));

        let (clamped, clamped_width, clamped_height) = extract_single(
            &source,
            500.0,
            &crop_filter(Some([0.9, 0.9, 0.5, 0.5]))
                .unwrap()
                .unwrap(),
            &work,
        )
        .unwrap();
        assert!(!clamped.is_empty());
        assert_eq!((clamped_width, clamped_height), (640, 360));

        let request = FrameRequest {
            r#ref: "source".into(),
            timestamps_ms: vec![500.0],
            width: Some(320),
            height: Some(180),
            crop_norm: Some([0.25, 0.25, 0.5, 0.5]),
            show_coordinate_grid: true,
            render_subtitles: true,
            ass_text: Some(
                "[Script Info]\nScriptType: v4.00+\nPlayResX: 1280\nPlayResY: 720\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Arial,48,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,2,1,2,20,20,30,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:00.00,0:00:02.00,Default,,0,0,0,,TEST\\NFRAME\n"
                    .into(),
            ),
            fonts_dir: None,
        };
        let (filters, ass_path) = subtitle_filter(&request, &work).unwrap();
        let (_, scaled_width, scaled_height) = extract_single(&source, 500.0, &filters, &work)
            .expect("rendered, gridded, cropped frame should extract");
        assert_eq!((scaled_width, scaled_height), (320, 180));
        if let Some(path) = ass_path {
            let _ = std::fs::remove_file(path);
        }
        let _ = std::fs::remove_dir_all(work);
    }
}
