//! Embedded stream inspection and final-video export.
//!
//! The document model stays in TypeScript. This module only shells out to FFmpeg:
//! probe what is inside the source, extract a text subtitle for editing, then mux
//! the serialized document and its font attachments back into a new file.

use std::path::{Path, PathBuf};

use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

use crate::{
    files::decode_text,
    media::{command_for, probe_json},
    state::AppState,
};

const MAX_FONT_BYTES: usize = 48 * 1024 * 1024;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaStreamInfo {
    pub index: u32,
    pub kind: String,
    pub codec: String,
    pub language: Option<String>,
    pub title: Option<String>,
    pub default: bool,
    pub forced: bool,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub channels: Option<u32>,
    pub file_name: Option<String>,
    pub mime_type: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaStreams {
    pub container: String,
    pub duration_ms: f64,
    pub streams: Vec<MediaStreamInfo>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EmbeddedSubtitle {
    pub stream: MediaStreamInfo,
    pub text: String,
    pub format: String,
    pub encoding: String,
    pub warnings: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EmbeddedFontPayload {
    pub name: String,
    pub bytes: Vec<u8>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportFont {
    pub name: String,
    pub path: Option<String>,
    pub bytes_base64: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoExportRequest {
    pub subtitle_text: String,
    pub subtitle_format: String,
    pub title: String,
    pub mode: String,
    pub container: String,
    pub suggested_name: String,
    pub replace_subtitle_index: Option<u32>,
    #[serde(default = "default_true")]
    pub keep_existing_subtitles: bool,
    #[serde(default = "default_true")]
    pub keep_existing_attachments: bool,
    pub subtitle_stream_indices: Option<Vec<u32>>,
    pub attachment_stream_indices: Option<Vec<u32>>,
    pub subtitle_language: Option<String>,
    #[serde(default)]
    pub fonts: Vec<ExportFont>,
    pub audio_stream_index: Option<u32>,
}

fn default_true() -> bool {
    true
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoExportResult {
    pub saved: bool,
    pub name: String,
    pub path: Option<String>,
    pub bytes: u64,
    pub mode: String,
    pub warnings: Vec<String>,
}

fn string(value: &serde_json::Value, key: &str) -> Option<String> {
    value
        .get(key)
        .and_then(|item| item.as_str())
        .map(str::trim)
        .filter(|item| !item.is_empty())
        .map(ToOwned::to_owned)
}

fn number(value: &serde_json::Value, key: &str) -> Option<f64> {
    value
        .get(key)
        .and_then(|item| item.as_f64().or_else(|| item.as_str()?.parse().ok()))
}

fn stream_kind(codec_type: &str) -> String {
    match codec_type {
        "video" => "video",
        "audio" => "audio",
        "subtitle" => "subtitle",
        "attachment" => "attachment",
        _ => "data",
    }
    .to_string()
}

fn parse_streams(probe: &serde_json::Value) -> MediaStreams {
    let format = probe.get("format").cloned().unwrap_or_default();
    let streams = probe
        .get("streams")
        .and_then(|value| value.as_array())
        .map(|streams| {
            streams
                .iter()
                .filter_map(|stream| {
                    let index = number(stream, "index")? as u32;
                    let tags = stream.get("tags").cloned().unwrap_or_default();
                    let disposition = stream.get("disposition").cloned().unwrap_or_default();
                    let codec_type = string(stream, "codec_type").unwrap_or_default();
                    Some(MediaStreamInfo {
                        index,
                        kind: stream_kind(&codec_type),
                        codec: string(stream, "codec_name").unwrap_or_default(),
                        language: string(&tags, "language"),
                        title: string(&tags, "title"),
                        default: number(&disposition, "default").unwrap_or(0.0) > 0.0,
                        forced: number(&disposition, "forced").unwrap_or(0.0) > 0.0,
                        width: number(stream, "width").map(|value| value as u32),
                        height: number(stream, "height").map(|value| value as u32),
                        channels: number(stream, "channels").map(|value| value as u32),
                        file_name: string(&tags, "filename"),
                        mime_type: string(&tags, "mimetype"),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    MediaStreams {
        container: string(&format, "format_name").unwrap_or_default(),
        duration_ms: number(&format, "duration").unwrap_or(0.0) * 1000.0,
        streams,
    }
}

fn inspect_path(path: &Path) -> anyhow::Result<MediaStreams> {
    Ok(parse_streams(&probe_json(path)?))
}

fn font_extension(name: &str) -> Option<&'static str> {
    let extension = name.rsplit_once('.')?.1.to_ascii_lowercase();
    match extension.as_str() {
        "ttf" => Some("ttf"),
        "otf" => Some("otf"),
        "ttc" => Some("ttc"),
        "woff" => Some("woff"),
        "woff2" => Some("woff2"),
        _ => None,
    }
}

fn safe_font_name(name: &str) -> String {
    let base = Path::new(name)
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("font.ttf");
    base.chars()
        .map(|character| {
            if character.is_ascii_alphanumeric()
                || character == '.'
                || character == '-'
                || character == '_'
                || character == ' '
            {
                character
            } else {
                '_'
            }
        })
        .collect::<String>()
        .trim()
        .to_string()
}

fn mime_for_font(name: &str) -> &'static str {
    match font_extension(name) {
        Some("ttf") | Some("ttc") => "font/ttf",
        Some("otf") => "font/otf",
        Some("woff") => "font/woff",
        Some("woff2") => "font/woff2",
        _ => "application/octet-stream",
    }
}

fn stderr_tail(output: &std::process::Output) -> String {
    let text = String::from_utf8_lossy(&output.stderr);
    text.chars()
        .rev()
        .take(1_200)
        .collect::<String>()
        .chars()
        .rev()
        .collect()
}

fn run_ffmpeg_at(args: &[String], operation: &str, work_dir: Option<&Path>) -> anyhow::Result<()> {
    let mut command = command_for(&crate::toolchain::ffmpeg());
    if let Some(directory) = work_dir {
        command.current_dir(directory);
    }
    let output = command
        .args(args)
        .output()
        .map_err(|error| anyhow::anyhow!("FFmpeg is not available ({error})."))?;
    if !output.status.success() {
        anyhow::bail!("{operation} failed: {}", stderr_tail(&output).trim());
    }
    Ok(())
}

fn run_ffmpeg(args: &[String], operation: &str) -> anyhow::Result<()> {
    run_ffmpeg_at(args, operation, None)
}

#[tauri::command]
pub fn media_inspect_streams(
    state: State<'_, AppState>,
    r#ref: String,
) -> Result<MediaStreams, String> {
    let path = state.path_of(&r#ref).map_err(|error| error.to_string())?;
    inspect_path(&path).map_err(|error| error.to_string())
}

fn extract_subtitle_blocking(
    source: &Path,
    stream_index: u32,
    work: &Path,
) -> anyhow::Result<EmbeddedSubtitle> {
    let streams = inspect_path(source)?;
    let stream = streams
        .streams
        .iter()
        .find(|stream| stream.index == stream_index)
        .ok_or_else(|| anyhow::anyhow!("Stream {stream_index} does not exist in this file."))?
        .clone();
    if stream.kind != "subtitle" {
        anyhow::bail!("Stream {stream_index} is not a subtitle track.");
    }
    let (extension, encoder, format) = match stream.codec.as_str() {
        "ass" => ("ass", "copy", "ass"),
        "ssa" => ("ass", "ass", "ass"),
        "subrip" => ("srt", "srt", "srt"),
        "webvtt" => ("srt", "srt", "srt"),
        "mov_text" | "text" => ("srt", "srt", "srt"),
        "hdmv_pgs_subtitle" | "dvd_subtitle" | "dvb_subtitle" | "xsub" => {
            anyhow::bail!(
                "This is an image-based subtitle track (PGS/DVD). It cannot be edited as text; use OCR first."
            )
        }
        codec => {
            anyhow::bail!(
                "The {codec} subtitle codec is not editable here. Convert it to text subtitles first."
            )
        }
    };
    std::fs::create_dir_all(work)?;
    let output_path = work.join(format!("track-{}.{}", uuid::Uuid::new_v4(), extension));
    let args = vec![
        "-hide_banner".to_string(),
        "-loglevel".to_string(),
        "error".to_string(),
        "-y".to_string(),
        "-i".to_string(),
        source.to_string_lossy().to_string(),
        "-map".to_string(),
        format!("0:{stream_index}"),
        "-c:s".to_string(),
        encoder.to_string(),
        output_path.to_string_lossy().to_string(),
    ];
    run_ffmpeg(&args, "Subtitle extraction")?;
    let bytes = std::fs::read(&output_path)?;
    let _ = std::fs::remove_file(&output_path);
    let (text, encoding, _) = decode_text(&bytes);
    let mut warnings = Vec::new();
    if text.contains('\u{FFFD}') {
        warnings
            .push("Some characters could not be decoded; review the imported text.".to_string());
    }
    if text.trim().is_empty() {
        warnings.push("This track is empty.".to_string());
    }
    Ok(EmbeddedSubtitle {
        stream,
        text,
        format: format.to_string(),
        encoding,
        warnings,
    })
}

#[tauri::command]
pub fn media_extract_subtitle(
    state: State<'_, AppState>,
    r#ref: String,
    stream_index: u32,
) -> Result<EmbeddedSubtitle, String> {
    let source = state.path_of(&r#ref).map_err(|error| error.to_string())?;
    extract_subtitle_blocking(&source, stream_index, &state.cache_dir.join("tracks"))
        .map_err(|error| error.to_string())
}

fn extract_fonts_blocking(source: &Path, work: &Path) -> anyhow::Result<Vec<EmbeddedFontPayload>> {
    let streams = inspect_path(source)?;
    std::fs::create_dir_all(work)?;
    let mut fonts = Vec::new();
    for (attachment_ordinal, stream) in streams
        .streams
        .iter()
        .filter(|stream| stream.kind == "attachment")
        .enumerate()
    {
        let next_ordinal = attachment_ordinal as u32;
        let Some(name) = stream.file_name.clone() else {
            continue;
        };
        if font_extension(&name).is_none() {
            continue;
        }
        let output_path = work.join(format!(
            "font-{}-{}",
            uuid::Uuid::new_v4(),
            safe_font_name(&name)
        ));
        let args = vec![
            "-hide_banner".to_string(),
            "-loglevel".to_string(),
            "error".to_string(),
            "-y".to_string(),
            "-dump_attachment:t:".to_string() + &next_ordinal.to_string(),
            output_path.to_string_lossy().to_string(),
            "-i".to_string(),
            source.to_string_lossy().to_string(),
            "-f".to_string(),
            "null".to_string(),
            "-".to_string(),
        ];
        if let Err(error) = run_ffmpeg(&args, "Font attachment extraction") {
            let _ = std::fs::remove_file(&output_path);
            return Err(anyhow::anyhow!("Could not extract “{name}”: {error}"));
        }
        let bytes = std::fs::read(&output_path)?;
        let _ = std::fs::remove_file(&output_path);
        fonts.push(EmbeddedFontPayload { name, bytes });
    }
    Ok(fonts)
}

#[tauri::command]
pub fn media_extract_fonts(
    state: State<'_, AppState>,
    r#ref: String,
) -> Result<Vec<EmbeddedFontPayload>, String> {
    let source = state.path_of(&r#ref).map_err(|error| error.to_string())?;
    extract_fonts_blocking(&source, &state.cache_dir.join("attachments"))
        .map_err(|error| error.to_string())
}

fn write_font(
    font: &ExportFont,
    directory: &Path,
    warnings: &mut Vec<String>,
) -> anyhow::Result<Option<PathBuf>> {
    let name = safe_font_name(&font.name);
    if font_extension(&name).is_none() {
        warnings.push(format!(
            "Skipped “{}”: only TTF, OTF, TTC, WOFF, and WOFF2 fonts can be attached.",
            font.name
        ));
        return Ok(None);
    }
    let path = directory.join(format!("{}-{name}", uuid::Uuid::new_v4()));
    if let Some(encoded) = &font.bytes_base64 {
        let bytes = STANDARD
            .decode(encoded)
            .map_err(|error| anyhow::anyhow!("Could not read “{}”: {error}", font.name))?;
        if bytes.len() > MAX_FONT_BYTES {
            warnings.push(format!(
                "Skipped “{}”: the font is larger than 48 MB.",
                font.name
            ));
            return Ok(None);
        }
        std::fs::write(&path, bytes)?;
        return Ok(Some(path));
    }
    let Some(source) = &font.path else {
        warnings.push(format!(
            "Skipped “{}”: no font bytes were supplied.",
            font.name
        ));
        return Ok(None);
    };
    let source_path = PathBuf::from(source);
    if !source_path.is_file() {
        warnings.push(format!(
            "Skipped “{}”: the font file no longer exists.",
            font.name
        ));
        return Ok(None);
    }
    let size = std::fs::metadata(&source_path)?.len() as usize;
    if size > MAX_FONT_BYTES {
        warnings.push(format!(
            "Skipped “{}”: the font is larger than 48 MB.",
            font.name
        ));
        return Ok(None);
    }
    std::fs::copy(&source_path, &path)?;
    Ok(Some(path))
}

fn ensure_extension(mut path: PathBuf, extension: &str) -> PathBuf {
    match path.extension().and_then(|value| value.to_str()) {
        Some(existing) if existing.eq_ignore_ascii_case(extension) => {}
        _ => {
            path.set_extension(extension);
        }
    }
    path
}

fn add_stream_maps<'a>(
    args: &mut Vec<String>,
    streams: &'a MediaStreams,
    request: &VideoExportRequest,
) -> (usize, usize, Option<&'a MediaStreamInfo>) {
    let mut kept_subtitles = 0usize;
    let mut kept_attachments = 0usize;
    let mut replaced: Option<&MediaStreamInfo> = None;
    for stream in &streams.streams {
        if stream.kind == "subtitle" {
            if request.replace_subtitle_index == Some(stream.index) {
                replaced = Some(stream);
                continue;
            }
            if !request.keep_existing_subtitles {
                continue;
            }
            if request
                .subtitle_stream_indices
                .as_ref()
                .is_some_and(|indices| !indices.contains(&stream.index))
            {
                continue;
            }
            kept_subtitles += 1;
        }
        if stream.kind == "attachment" {
            if !request.keep_existing_attachments {
                continue;
            }
            if request
                .attachment_stream_indices
                .as_ref()
                .is_some_and(|indices| !indices.contains(&stream.index))
            {
                continue;
            }
            kept_attachments += 1;
        }
        if stream.kind == "audio" {
            if let Some(selected) = request.audio_stream_index {
                if selected != stream.index {
                    continue;
                }
            }
        }
        args.push("-map".to_string());
        args.push(format!("0:{}", stream.index));
    }
    (kept_subtitles, kept_attachments, replaced)
}

fn export_blocking(
    source: &Path,
    output: &Path,
    request: VideoExportRequest,
    work: &Path,
) -> anyhow::Result<VideoExportResult> {
    if request.subtitle_text.trim().is_empty() {
        anyhow::bail!("The subtitle document is empty.");
    }
    if request.subtitle_format != "ass" && request.subtitle_format != "srt" {
        anyhow::bail!("Only ASS and SRT subtitle documents can be exported.");
    }
    let streams = inspect_path(source)?;
    std::fs::create_dir_all(work)?;
    let subtitle_path = work.join(format!("export.{}", request.subtitle_format));
    std::fs::write(&subtitle_path, request.subtitle_text.as_bytes())?;
    let mut warnings = Vec::new();
    let fonts_dir = work.join("fonts");
    std::fs::create_dir_all(&fonts_dir)?;
    let mut font_paths = Vec::new();
    let mut font_names = Vec::new();
    for font in &request.fonts {
        if let Some(path) = write_font(font, &fonts_dir, &mut warnings)? {
            font_names.push(safe_font_name(&font.name));
            font_paths.push(path);
        }
    }
    let mode = if request.mode == "burn-in" {
        "burn-in"
    } else {
        "softsub"
    };
    if mode == "burn-in" && request.container != "mp4" {
        anyhow::bail!("Burned-in subtitles require an MP4 output.");
    }
    if mode == "softsub" && request.container != "mkv" {
        anyhow::bail!("Soft subtitles and font attachments require an MKV output.");
    }
    let mut args = vec![
        "-hide_banner".to_string(),
        "-loglevel".to_string(),
        "error".to_string(),
        "-y".to_string(),
        "-i".to_string(),
        source.to_string_lossy().to_string(),
    ];
    if mode == "burn-in" {
        args.push("-i".to_string());
        args.push(subtitle_path.to_string_lossy().to_string());
        args.push("-map".to_string());
        args.push("0:v:0".to_string());
        let audio = request
            .audio_stream_index
            .map(|index| format!("0:{index}"))
            .unwrap_or_else(|| "0:a:0?".to_string());
        args.push("-map".to_string());
        args.push(audio);
        // Run FFmpeg with the work directory as cwd so the filter graph can use
        // relative paths. Windows drive colons are filter-option separators and
        // cannot be passed through `ass=` unescaped.
        let filter = if font_paths.is_empty() {
            "ass=export.ass".to_string()
        } else {
            "ass=export.ass:fontsdir=fonts".to_string()
        };
        args.push("-vf".to_string());
        args.push(filter);
        args.push("-c:v".to_string());
        args.push("libx264".to_string());
        args.push("-preset".to_string());
        args.push("veryfast".to_string());
        args.push("-crf".to_string());
        args.push("20".to_string());
        args.push("-pix_fmt".to_string());
        args.push("yuv420p".to_string());
        args.push("-c:a".to_string());
        args.push("aac".to_string());
        args.push("-b:a".to_string());
        args.push("192k".to_string());
        args.push("-movflags".to_string());
        args.push("+faststart".to_string());
    } else {
        args.push("-i".to_string());
        args.push(subtitle_path.to_string_lossy().to_string());
        let (kept_subtitles, kept_attachments, replaced) =
            add_stream_maps(&mut args, &streams, &request);
        args.push("-map".to_string());
        args.push("1:0".to_string());
        args.push("-c".to_string());
        args.push("copy".to_string());
        let subtitle_ordinal = kept_subtitles;
        let language = request
            .subtitle_language
            .clone()
            .or_else(|| replaced.and_then(|stream| stream.language.clone()))
            .unwrap_or_else(|| "und".to_string());
        args.push(format!("-metadata:s:s:{subtitle_ordinal}"));
        args.push(format!("language={language}"));
        args.push(format!("-metadata:s:s:{subtitle_ordinal}"));
        args.push(format!("title={}", request.title));
        if replaced.map(|stream| stream.default).unwrap_or(false) {
            args.push(format!("-disposition:s:{subtitle_ordinal}"));
            args.push("default".to_string());
        }
        if !request.keep_existing_attachments
            && streams
                .streams
                .iter()
                .any(|stream| stream.kind == "attachment")
        {
            warnings.push("Existing font attachments were dropped from the export.".to_string());
        }
        for (offset, path) in font_paths.iter().enumerate() {
            let name = font_names
                .get(offset)
                .cloned()
                .unwrap_or_else(|| "font.ttf".to_string());
            args.push("-attach".to_string());
            args.push(path.to_string_lossy().to_string());
            let attachment_index = kept_attachments + offset;
            args.push(format!("-metadata:s:t:{attachment_index}"));
            args.push(format!("mimetype={}", mime_for_font(&name)));
            args.push(format!("-metadata:s:t:{attachment_index}"));
            args.push(format!("filename={name}"));
        }
        args.push("-map_metadata".to_string());
        args.push("0".to_string());
        args.push("-map_chapters".to_string());
        args.push("0".to_string());
    }
    args.push(output.to_string_lossy().to_string());
    run_ffmpeg_at(
        &args,
        if mode == "burn-in" {
            "Burned-in export"
        } else {
            "Video export"
        },
        if mode == "burn-in" { Some(work) } else { None },
    )?;
    let bytes = std::fs::metadata(output)
        .map(|metadata| metadata.len())
        .unwrap_or(0);
    Ok(VideoExportResult {
        saved: true,
        name: output
            .file_name()
            .and_then(|value| value.to_str())
            .unwrap_or("export")
            .to_string(),
        path: Some(output.to_string_lossy().to_string()),
        bytes,
        mode: mode.to_string(),
        warnings,
    })
}

#[tauri::command]
pub async fn media_export_video(
    app: AppHandle,
    state: State<'_, AppState>,
    r#ref: String,
    request: VideoExportRequest,
) -> Result<VideoExportResult, String> {
    let source = state.path_of(&r#ref).map_err(|error| error.to_string())?;
    let extension = if request.container == "mp4" {
        "mp4"
    } else {
        "mkv"
    };
    let picked = app
        .dialog()
        .file()
        .set_file_name(&request.suggested_name)
        .add_filter(
            if extension == "mp4" {
                "MP4 video"
            } else {
                "Matroska video"
            },
            &[extension],
        )
        .blocking_save_file();
    let Some(picked) = picked else {
        return Ok(VideoExportResult {
            saved: false,
            name: request.suggested_name.clone(),
            path: None,
            bytes: 0,
            mode: request.mode.clone(),
            warnings: Vec::new(),
        });
    };
    let output = ensure_extension(
        picked
            .into_path()
            .map_err(|error| format!("Could not resolve the export path: {error}"))?,
        extension,
    );
    if output == source {
        return Err("Choose a new file; the source video cannot be overwritten.".to_string());
    }
    let work = state
        .cache_dir
        .join(format!("export-{}", uuid::Uuid::new_v4()));
    let result = tauri::async_runtime::spawn_blocking(move || {
        let result = export_blocking(&source, &output, request, &work);
        if result.is_err() {
            let _ = std::fs::remove_file(&output);
        }
        let _ = std::fs::remove_dir_all(&work);
        result
    })
    .await
    .map_err(|error| error.to_string())?
    .map_err(|error| error.to_string())?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::{
        ensure_extension, export_blocking, extract_fonts_blocking, extract_subtitle_blocking,
        font_extension, inspect_path, parse_streams, safe_font_name, ExportFont,
        VideoExportRequest,
    };
    use std::{path::PathBuf, process::Command};

    #[test]
    fn parses_tracks_and_attachment_metadata() {
        let probe = serde_json::json!({
            "format": { "format_name": "matroska,webm", "duration": "12.5" },
            "streams": [
                { "index": 0, "codec_type": "video", "codec_name": "h264", "width": 1920, "height": 1080, "disposition": { "default": 1 } },
                { "index": 1, "codec_type": "audio", "codec_name": "aac", "channels": 2, "tags": { "language": "jpn" }, "disposition": { "default": 1 } },
                { "index": 2, "codec_type": "subtitle", "codec_name": "ass", "tags": { "language": "eng", "title": "Full" }, "disposition": { "default": 0, "forced": 0 } },
                { "index": 3, "codec_type": "attachment", "codec_name": "ttf", "tags": { "filename": "Sign.otf", "mimetype": "font/otf" } }
            ]
        });
        let streams = parse_streams(&probe);
        assert_eq!(streams.container, "matroska,webm");
        assert_eq!(streams.duration_ms, 12_500.0);
        assert_eq!(streams.streams.len(), 4);
        assert_eq!(streams.streams[2].kind, "subtitle");
        assert_eq!(streams.streams[2].language.as_deref(), Some("eng"));
        assert_eq!(streams.streams[3].kind, "attachment");
        assert_eq!(streams.streams[3].file_name.as_deref(), Some("Sign.otf"));
        assert_eq!(streams.streams[3].mime_type.as_deref(), Some("font/otf"));
    }

    #[test]
    fn accepts_only_font_extensions() {
        assert_eq!(font_extension("Sign.OTF"), Some("otf"));
        assert_eq!(font_extension("font.woff2"), Some("woff2"));
        assert_eq!(font_extension("readme.txt"), None);
    }

    #[test]
    fn sanitizes_attachment_names_and_keeps_extension() {
        assert_eq!(safe_font_name("../evil:name.ttf"), "evil_name.ttf");
        assert_eq!(safe_font_name("Noto Sans JP.otf"), "Noto Sans JP.otf");
    }

    #[test]
    fn appends_or_keeps_the_requested_extension() {
        assert_eq!(
            ensure_extension(PathBuf::from("cut"), "mkv"),
            PathBuf::from("cut.mkv")
        );
        assert_eq!(
            ensure_extension(PathBuf::from("cut.MKV"), "mkv"),
            PathBuf::from("cut.MKV")
        );
    }

    fn sidecars() -> Option<(PathBuf, PathBuf)> {
        let base = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("binaries");
        let mut ffmpeg = None;
        let mut ffprobe = None;
        for entry in std::fs::read_dir(base).ok()?.flatten() {
            let path = entry.path();
            let name = path.file_name()?.to_string_lossy().to_string();
            if name.starts_with("ffmpeg-") && !name.ends_with(".gitkeep") {
                ffmpeg = Some(path.clone());
            }
            if name.starts_with("ffprobe-") && !name.ends_with(".gitkeep") {
                ffprobe = Some(path);
            }
        }
        Some((ffmpeg?, ffprobe?))
    }

    fn ffmpeg_test(args: &[&str]) {
        let output = Command::new(crate::toolchain::ffmpeg())
            .args(args)
            .output()
            .expect("ffmpeg should spawn");
        assert!(
            output.status.success(),
            "ffmpeg failed: {}",
            String::from_utf8_lossy(&output.stderr)
        );
    }

    #[test]
    fn round_trips_softsub_export_with_attachment() {
        let Some((ffmpeg, ffprobe)) = sidecars() else {
            return;
        };
        std::env::set_var("FFMPEG_PATH", &ffmpeg);
        std::env::set_var("FFPROBE_PATH", &ffprobe);
        let root =
            std::env::temp_dir().join(format!("subtitle-agent-export-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let source = root.join("source.mkv");
        let font = root.join("Test.ttf");
        let subs = root.join("subs.ass");
        std::fs::write(&font, b"not-a-real-font").unwrap();
        std::fs::write(
            &subs,
            "[Script Info]\nScriptType: v4.00+\nPlayResX: 320\nPlayResY: 180\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Arial,24,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,2,1,2,10,10,10,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:00.10,0:00:01.80,Default,,0,0,0,,Hello\n",
        )
        .unwrap();
        ffmpeg_test(&[
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "color=c=black:s=320x180:d=2",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:duration=2",
            "-i",
            subs.to_str().unwrap(),
            "-attach",
            font.to_str().unwrap(),
            "-metadata:s:t:0",
            "mimetype=font/ttf",
            "-metadata:s:t:0",
            "filename=Test.ttf",
            "-map",
            "0:v:0",
            "-map",
            "1:a:0",
            "-map",
            "2:0",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-c:s",
            "ass",
            "-metadata:s:s:0",
            "language=jpn",
            source.to_str().unwrap(),
        ]);
        let inspected = inspect_path(&source).unwrap();
        let subtitle = inspected
            .streams
            .iter()
            .find(|stream| stream.kind == "subtitle")
            .unwrap();
        let subtitle_index = subtitle.index;
        let attachment = inspected
            .streams
            .iter()
            .find(|stream| stream.kind == "attachment")
            .unwrap();
        assert_eq!(attachment.file_name.as_deref(), Some("Test.ttf"));
        let extracted = extract_fonts_blocking(&source, &root.join("attachments")).unwrap();
        assert_eq!(extracted.len(), 1);
        assert_eq!(extracted[0].name, "Test.ttf");
        assert_eq!(extracted[0].bytes, b"not-a-real-font");
        let extracted_subtitle =
            extract_subtitle_blocking(&source, subtitle_index, &root.join("tracks")).unwrap();
        assert_eq!(extracted_subtitle.format, "ass");
        assert_eq!(extracted_subtitle.stream.index, subtitle_index);
        assert!(extracted_subtitle.text.contains("Hello"));
        let output = root.join("out.mkv");
        let result = export_blocking(
            &source,
            &output,
            VideoExportRequest {
                subtitle_text: "[Script Info]\nScriptType: v4.00+\nPlayResX: 320\nPlayResY: 180\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Arial,24,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,2,1,2,10,10,10,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:00.20,0:00:01.70,Default,,0,0,0,,Replaced\n".to_string(),
                subtitle_format: "ass".to_string(),
                title: "Test export".to_string(),
                mode: "softsub".to_string(),
                container: "mkv".to_string(),
                suggested_name: "out.mkv".to_string(),
                replace_subtitle_index: Some(subtitle_index),
                keep_existing_subtitles: true,
                keep_existing_attachments: true,
                subtitle_stream_indices: Some(Vec::new()),
                attachment_stream_indices: Some(vec![attachment.index]),
                subtitle_language: Some("eng".to_string()),
                fonts: Vec::<ExportFont>::new(),
                audio_stream_index: None,
            },
            &root.join("work"),
        )
        .unwrap();
        assert!(result.saved);
        assert!(output.is_file());
        let output_info = inspect_path(&output).unwrap();
        assert_eq!(
            output_info
                .streams
                .iter()
                .filter(|stream| stream.kind == "subtitle")
                .count(),
            1
        );
        assert_eq!(
            output_info
                .streams
                .iter()
                .filter(|stream| stream.kind == "attachment")
                .count(),
            1
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn burns_in_subtitles_to_mp4() {
        let Some((ffmpeg, ffprobe)) = sidecars() else {
            return;
        };
        std::env::set_var("FFMPEG_PATH", &ffmpeg);
        std::env::set_var("FFPROBE_PATH", &ffprobe);
        let root =
            std::env::temp_dir().join(format!("subtitle-agent-burn-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let source = root.join("source.mkv");
        ffmpeg_test(&[
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "color=c=navy:s=320x180:d=1",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:duration=1",
            "-map",
            "0:v:0",
            "-map",
            "1:a:0",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            source.to_str().unwrap(),
        ]);
        let output = root.join("burned.mp4");
        let result = export_blocking(
            &source,
            &output,
            VideoExportRequest {
                subtitle_text: "[Script Info]\nScriptType: v4.00+\nPlayResX: 320\nPlayResY: 180\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Arial,28,&H00FFFFFF,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,2,1,2,10,10,10,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:00.10,0:00:00.90,Default,,0,0,0,,Burned in\n".to_string(),
                subtitle_format: "ass".to_string(),
                title: "Burn test".to_string(),
                mode: "burn-in".to_string(),
                container: "mp4".to_string(),
                suggested_name: "burned.mp4".to_string(),
                replace_subtitle_index: None,
                keep_existing_subtitles: false,
                keep_existing_attachments: false,
                subtitle_stream_indices: None,
                attachment_stream_indices: None,
                subtitle_language: None,
                fonts: Vec::<ExportFont>::new(),
                audio_stream_index: None,
            },
            &root.join("work"),
        )
        .unwrap();
        assert!(result.saved);
        assert!(result.bytes > 0);
        let info = inspect_path(&output).unwrap();
        assert!(info.streams.iter().any(|stream| stream.kind == "video"));
        assert_eq!(info.container, "mov,mp4,m4a,3gp,3g2,mj2");
        let _ = std::fs::remove_dir_all(&root);
    }
}
