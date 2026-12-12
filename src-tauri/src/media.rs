use std::{
    io::Write,
    path::{Path, PathBuf},
    process::Command,
};

use base64::{engine::general_purpose::STANDARD, Engine};
use image::{ImageBuffer, Rgb, RgbImage};
use serde::{Deserialize, Serialize};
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

fn ffmpeg() -> String {
    std::env::var("FFMPEG_PATH").unwrap_or_else(|_| "ffmpeg".to_string())
}

fn ffprobe() -> String {
    std::env::var("FFPROBE_PATH").unwrap_or_else(|_| "ffprobe".to_string())
}

fn command(program: &str) -> Command {
    let mut command = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    command
}

fn probe_json(path: &Path) -> anyhow::Result<serde_json::Value> {
    let output = command(&ffprobe())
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
        .and_then(|item| item.as_str())
        .and_then(|item| item.parse::<f64>().ok())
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

#[tauri::command]
pub fn media_probe(state: State<'_, AppState>, r#ref: String) -> Result<MediaMetadata, String> {
    let path = state.path_of(&r#ref).map_err(|error| error.to_string())?;
    let probe = probe_json(&path).map_err(|error| error.to_string())?;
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
    let mime = match extension.as_str() {
        "mkv" => "video/x-matroska",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        "avi" => "video/x-msvideo",
        _ => "video/mp4",
    };
    let id = uuid::Uuid::new_v4().to_string();
    state
        .registry
        .insert_media(id.clone(), path.clone(), mime.to_string());
    let playback_url = format!(
        "{}/stream/{}/{}",
        state.server.base_url, state.server.token, id
    );
    let needs_proxy_remux = !matches!(extension.as_str(), "mp4" | "m4v" | "webm" | "mov")
        || !matches!(video_codec.as_str(), "h264" | "vp8" | "vp9" | "av1");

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

fn subtitle_filter(
    request: &FrameRequest,
    work_dir: &Path,
) -> anyhow::Result<(String, Option<PathBuf>)> {
    let mut filters = Vec::new();
    if let Some(crop) = request.crop_norm {
        let x = crop[0].clamp(0.0, 1.0);
        let y = crop[1].clamp(0.0, 1.0);
        let width = crop[2].clamp(0.001, 1.0);
        let height = crop[3].clamp(0.001, 1.0);
        filters.push(format!(
            "crop=iw*{x:.6}:ih*{y:.6}:iw*{width:.6}:ih*{height:.6}"
        ));
    }
    if let (Some(width), Some(height)) = (request.width, request.height) {
        if width > 0 && height > 0 {
            filters.push(format!(
                "scale={width}:{height}:force_original_aspect_ratio=decrease"
            ));
        }
    }
    if request.show_coordinate_grid {
        filters.push("drawgrid=w=iw/10:h=ih/10:t=1:c=yellow@0.5".to_string());
    }
    let mut ass_path = None;
    if request.render_subtitles {
        if let Some(ass) = &request.ass_text {
            let path = work_dir.join(format!("burn-{}.ass", uuid::Uuid::new_v4()));
            std::fs::write(&path, ass)?;
            let mut value = format!("ass={}", path.to_string_lossy().replace('\\', "/"));
            if let Some(fonts) = &request.fonts_dir {
                value.push_str(&format!(":fontsdir={}", fonts.replace('\\', "/")));
            }
            filters.push(value);
            ass_path = Some(path);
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
    let output = command(&ffmpeg())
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

fn label(ms: f64) -> String {
    let total_ms = ms.max(0.0).round() as i64;
    let millis = total_ms % 1000;
    let seconds = (total_ms / 1000) % 60;
    let minutes = (total_ms / 60_000) % 60;
    let hours = total_ms / 3_600_000;
    format!("{hours:02}:{minutes:02}:{seconds:02}.{millis:03}")
}

#[tauri::command]
pub fn extract_frames(
    state: State<'_, AppState>,
    request: FrameRequest,
) -> Result<Vec<FrameImage>, String> {
    let source = state
        .path_of(&request.r#ref)
        .map_err(|error| error.to_string())?;
    let work = state.data_dir.join("cache");
    let (filters, ass_path) =
        subtitle_filter(&request, &work).map_err(|error| error.to_string())?;
    let mut frames = Vec::new();
    for timestamp in &request.timestamps_ms {
        let (bytes, width, height) = extract_single(&source, *timestamp, &filters, &work)
            .map_err(|error| error.to_string())?;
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
    Ok(frames)
}

#[tauri::command]
pub fn create_contact_sheet(
    state: State<'_, AppState>,
    request: ContactSheetRequest,
) -> Result<ContactSheetResult, String> {
    let source = state
        .path_of(&request.r#ref)
        .map_err(|error| error.to_string())?;
    let work = state.data_dir.join("cache");
    let count = request.max_frames.clamp(4, 12) as usize;
    let columns = request.columns.unwrap_or(3).clamp(2, 4) as usize;
    let rows = (count + columns - 1) / columns;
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
pub fn analyze_scenes(state: State<'_, AppState>, r#ref: String) -> Result<SceneAnalysis, String> {
    let source = state.path_of(&r#ref).map_err(|error| error.to_string())?;
    let output = command(&ffmpeg())
        .args([
            "-hide_banner",
            "-nostats",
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

    let silence = command(&ffmpeg())
        .args([
            "-hide_banner",
            "-nostats",
            "-i",
            &source.to_string_lossy(),
            "-af",
            "silencedetect=n=-35dB:d=0.6",
            "-f",
            "null",
            "-",
        ])
        .output()
        .map_err(|error| format!("FFmpeg is not available: {error}"))?;
    let silence_text = String::from_utf8_lossy(&silence.stderr);
    let mut speech = Vec::new();
    let mut cursor = 0.0;
    let mut silence_start: Option<f64> = None;
    for line in silence_text.lines() {
        if let Some(rest) = line.split("silence_start:").nth(1) {
            if let Ok(value) = rest.trim().parse::<f64>() {
                silence_start = Some(value * 1000.0);
                if value * 1000.0 > cursor + 120.0 {
                    speech.push(SpeechSegment {
                        start_ms: cursor,
                        end_ms: value * 1000.0,
                    });
                }
            }
        }
        if let Some(rest) = line.split("silence_end:").nth(1) {
            if let Ok(value) = rest.split_whitespace().next().unwrap_or("0").parse::<f64>() {
                cursor = value * 1000.0;
                silence_start = None;
            }
        }
    }
    let _ = silence_start;
    Ok(SceneAnalysis {
        scene_boundaries_ms: scenes,
        speech_segments: speech,
    })
}

#[tauri::command]
pub fn extract_waveform(
    state: State<'_, AppState>,
    r#ref: String,
    samples_per_second: Option<u32>,
) -> Result<Vec<f64>, String> {
    let source = state.path_of(&r#ref).map_err(|error| error.to_string())?;
    let rate = samples_per_second.unwrap_or(12).clamp(2, 120) as usize;
    let output = command(&ffmpeg())
        .args([
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            &source.to_string_lossy(),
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
}

#[tauri::command]
pub fn burn_in_frame(
    state: State<'_, AppState>,
    request: FrameRequest,
) -> Result<Option<FrameImage>, String> {
    let source = state
        .path_of(&request.r#ref)
        .map_err(|error| error.to_string())?;
    let Some(ass) = request.ass_text else {
        return Ok(None);
    };
    let timestamp = request.timestamps_ms.first().copied().unwrap_or(0.0);
    let work = state.data_dir.join("cache");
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
}

#[tauri::command]
pub fn sample_color(
    state: State<'_, AppState>,
    r#ref: String,
    timestamp_ms: f64,
    x: u32,
    y: u32,
) -> Result<FrameProbeResult, String> {
    let source = state.path_of(&r#ref).map_err(|error| error.to_string())?;
    let work = state.data_dir.join("cache");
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
}

#[allow(dead_code)]
fn write_temp(path: &Path, bytes: &[u8]) -> anyhow::Result<()> {
    let mut file = std::fs::File::create(path)?;
    file.write_all(bytes)?;
    Ok(())
}
