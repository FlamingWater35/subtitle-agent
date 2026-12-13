use std::{
    io::Write,
    path::{Path, PathBuf},
};

use encoding_rs::{Encoding, UTF_16BE, UTF_16LE, UTF_8};
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

use crate::state::{now_ms, AppState, FileRef, ReadTextResult, RecentProject, SaveResult};

pub fn decode_text(bytes: &[u8]) -> (String, String, bool) {
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        let (text, _, _) = UTF_8.decode(&bytes[3..]);
        return (text.into_owned(), "UTF-8".to_string(), true);
    }
    if bytes.starts_with(&[0xFF, 0xFE]) {
        let (text, _, _) = UTF_16LE.decode(&bytes[2..]);
        return (text.into_owned(), "UTF-16LE".to_string(), true);
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        let (text, _, _) = UTF_16BE.decode(&bytes[2..]);
        return (text.into_owned(), "UTF-16BE".to_string(), true);
    }
    let mut detector = chardetng::EncodingDetector::new();
    detector.feed(bytes, true);
    let encoding: &'static Encoding = detector.guess(None, true);
    let (text, _, had_errors) = encoding.decode(bytes);
    let mut label = encoding.name().to_string();
    if had_errors {
        label.push_str(" (repaired)");
    }
    (text.into_owned(), label, false)
}

fn filter_for(kind: &str) -> (&'static str, Vec<&'static str>) {
    match kind {
        "video" => ("Video", vec!["mp4", "mkv", "webm", "mov", "m4v", "avi"]),
        "subtitle" => ("Subtitles", vec!["ass", "ssa", "srt", "vtt"]),
        "font" => ("Fonts", vec!["ttf", "otf", "ttc", "woff", "woff2"]),
        "source" => (
            "Source material",
            vec!["txt", "md", "markdown", "epub", "pdf"],
        ),
        "project" => ("Subtitle Agent project", vec!["json"]),
        _ => ("Files", vec!["*"]),
    }
}

fn file_path(path: tauri_plugin_dialog::FilePath) -> anyhow::Result<PathBuf> {
    path.into_path()
        .map_err(|error| anyhow::anyhow!("Could not resolve the selected file: {error}"))
}

#[tauri::command]
pub async fn pick_file(
    app: AppHandle,
    state: State<'_, AppState>,
    kind: String,
) -> Result<Option<FileRef>, String> {
    let (label, extensions) = filter_for(&kind);
    let picked = app
        .dialog()
        .file()
        .add_filter(label, &extensions)
        .blocking_pick_file();
    let Some(path) = picked else {
        return Ok(None);
    };
    let path = file_path(path).map_err(|error| error.to_string())?;
    state
        .remember_file(&path)
        .map(Some)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn pick_files(
    app: AppHandle,
    state: State<'_, AppState>,
    kind: String,
) -> Result<Vec<FileRef>, String> {
    let (label, extensions) = filter_for(&kind);
    let picked = app
        .dialog()
        .file()
        .add_filter(label, &extensions)
        .blocking_pick_files();
    let Some(paths) = picked else {
        return Ok(Vec::new());
    };
    let mut files = Vec::new();
    for path in paths {
        let path = file_path(path).map_err(|error| error.to_string())?;
        files.push(
            state
                .remember_file(&path)
                .map_err(|error| error.to_string())?,
        );
    }
    Ok(files)
}

#[tauri::command]
pub fn file_from_path(state: State<'_, AppState>, path: String) -> Result<Option<FileRef>, String> {
    if !Path::new(&path).exists() {
        return Ok(None);
    }
    state
        .remember_file(Path::new(&path))
        .map(Some)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn read_text(state: State<'_, AppState>, r#ref: String) -> Result<ReadTextResult, String> {
    let path = state.path_of(&r#ref).map_err(|error| error.to_string())?;
    let bytes =
        std::fs::read(&path).map_err(|error| format!("Could not read this file: {error}"))?;
    let (text, encoding, had_bom) = decode_text(&bytes);
    let mut warnings = Vec::new();
    if text.contains('\u{FFFD}') {
        warnings.push("Some characters could not be decoded and were replaced.".to_string());
    }
    if bytes.len() > 25 * 1024 * 1024 {
        warnings.push("This is a large subtitle file; editing may be slower.".to_string());
    }
    Ok(ReadTextResult {
        text,
        encoding,
        had_bom,
        warnings,
    })
}

#[tauri::command]
pub fn read_bytes(state: State<'_, AppState>, r#ref: String) -> Result<Vec<u8>, String> {
    let path = state.path_of(&r#ref).map_err(|error| error.to_string())?;
    std::fs::read(path).map_err(|error| format!("Could not read this file: {error}"))
}

#[tauri::command]
pub async fn save_text(
    app: AppHandle,
    suggested_name: String,
    extensions: Vec<String>,
    text: String,
) -> Result<SaveResult, String> {
    let mut dialog = app.dialog().file().set_file_name(&suggested_name);
    let filters: Vec<&str> = extensions.iter().map(String::as_str).collect();
    if !filters.is_empty() {
        dialog = dialog.add_filter("Subtitle", &filters);
    }
    let picked = dialog.blocking_save_file();
    let Some(path) = picked else {
        return Ok(SaveResult {
            saved: false,
            path: None,
            name: suggested_name,
        });
    };
    let path = file_path(path).map_err(|error| error.to_string())?;
    std::fs::write(&path, text).map_err(|error| format!("Could not save: {error}"))?;
    Ok(SaveResult {
        saved: true,
        name: path
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or(&suggested_name)
            .to_string(),
        path: Some(path.to_string_lossy().to_string()),
    })
}

#[tauri::command]
pub fn save_project(
    state: State<'_, AppState>,
    name: String,
    json: String,
) -> Result<SaveResult, String> {
    let safe: String = name
        .chars()
        .map(|character| {
            if character.is_ascii_alphanumeric()
                || character == '-'
                || character == '_'
                || character == '.'
            {
                character
            } else {
                '-'
            }
        })
        .collect();
    let directory = state.data_dir.join("projects");
    std::fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
    let path = directory.join(format!("{safe}.subtitle-agent.json"));
    std::fs::write(&path, json).map_err(|error| format!("Could not save project: {error}"))?;
    Ok(SaveResult {
        saved: true,
        name: path
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or(&name)
            .to_string(),
        path: Some(path.to_string_lossy().to_string()),
    })
}

#[tauri::command]
pub async fn load_project(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Option<serde_json::Value>, String> {
    let picked = app
        .dialog()
        .file()
        .add_filter("Subtitle Agent project", &["json"])
        .blocking_pick_file();
    let Some(path) = picked else {
        return Ok(None);
    };
    let path = file_path(path).map_err(|error| error.to_string())?;
    let file = state
        .remember_file(&path)
        .map_err(|error| error.to_string())?;
    let json = std::fs::read_to_string(&path).map_err(|error| error.to_string())?;
    Ok(Some(serde_json::json!({ "file": file, "json": json })))
}

#[tauri::command]
pub fn find_sibling_subtitle(
    state: State<'_, AppState>,
    r#ref: String,
) -> Result<Option<FileRef>, String> {
    let path = state.path_of(&r#ref).map_err(|error| error.to_string())?;
    let Some(parent) = path.parent() else {
        return Ok(None);
    };
    let stem = path
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("");
    for extension in ["ass", "ssa", "srt", "vtt"] {
        let candidate = parent.join(format!("{stem}.{extension}"));
        if candidate.exists() {
            return state
                .remember_file(&candidate)
                .map(Some)
                .map_err(|error| error.to_string());
        }
    }
    Ok(None)
}

#[tauri::command]
pub fn recent_projects_list(state: State<'_, AppState>) -> Result<Vec<RecentProject>, String> {
    state
        .recent
        .lock()
        .map(|recent| recent.clone())
        .map_err(|_| "Recent projects are unavailable.".to_string())
}

#[tauri::command]
pub fn recent_projects_remember(
    state: State<'_, AppState>,
    project: RecentProject,
) -> Result<(), String> {
    {
        let mut recent = state
            .recent
            .lock()
            .map_err(|_| "Recent projects are unavailable.".to_string())?;
        recent.retain(|entry| entry.id != project.id);
        recent.insert(0, project);
        recent.truncate(12);
    }
    state.persist_recent().map_err(|error| error.to_string())
}

#[tauri::command]
pub fn recent_projects_forget(state: State<'_, AppState>, id: String) -> Result<(), String> {
    {
        let mut recent = state
            .recent
            .lock()
            .map_err(|_| "Recent projects are unavailable.".to_string())?;
        recent.retain(|entry| entry.id != id);
    }
    state.persist_recent().map_err(|error| error.to_string())
}

#[allow(dead_code)]
fn touch(path: &Path) {
    let _ = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .and_then(|mut file| file.write_all(b""));
}

#[allow(dead_code)]
fn timestamp() -> i64 {
    now_ms()
}
