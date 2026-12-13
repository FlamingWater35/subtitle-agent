#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod docs_commands;
mod documents;
mod files;
mod fonts;
mod logging;
mod media;
mod media_server;
mod media_tracks;
mod rag;
mod rag_commands;
mod secrets;
mod state;
mod toolchain;

use std::{path::PathBuf, sync::Arc};

use tauri::Manager;

use state::{AppState, MediaRegistry};

/// Uses an explicit override during development/tests, then the normal app data
/// directory, then a private temp directory. A locked-down cache must not turn into
/// an app that closes before it can show an error.
fn resolve_data_dir(app: &tauri::App) -> PathBuf {
    let mut candidates = Vec::new();
    if let Ok(path) = std::env::var("SUBTITLE_AGENT_DATA_DIR") {
        candidates.push(PathBuf::from(path));
    }
    if let Ok(path) = app.path().app_data_dir() {
        candidates.push(path);
    }
    candidates.push(std::env::temp_dir().join("SubtitleAgent"));
    for candidate in candidates {
        match std::fs::create_dir_all(&candidate) {
            Ok(()) => return candidate,
            Err(error) => logging::log(format!(
                "setup: data dir {candidate:?} unavailable: {error}"
            )),
        }
    }
    std::env::temp_dir().join("SubtitleAgent")
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    logging::install_panic_hook();
    logging::log("startup: begin");
    let result = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_http::init())
        .setup(|app| {
            logging::log("setup: begin");
            let data_dir = resolve_data_dir(app);
            logging::log(format!("setup: data dir {data_dir:?}"));
            toolchain::init(app.handle(), &data_dir);
            let registry = Arc::new(MediaRegistry::default());
            let server = tauri::async_runtime::block_on(media_server::start(registry.clone()))?;
            logging::log(format!("setup: media server {}", server.base_url));
            let state = AppState::new(data_dir.clone(), registry, server)?;
            app.manage(state);
            let window_config = app
                .config()
                .app
                .windows
                .first()
                .cloned()
                .ok_or_else(|| anyhow::anyhow!("The main window is not configured."))?;
            logging::log("setup: creating main window");
            tauri::WebviewWindowBuilder::from_config(app.handle(), &window_config)?
                .data_directory(data_dir.join("webview"))
                .build()?;
            logging::log("setup: main window created");
            logging::log("setup: complete");
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            files::pick_file,
            files::pick_files,
            files::file_from_path,
            files::read_text,
            files::read_bytes,
            files::save_text,
            files::save_project,
            files::load_project,
            files::find_sibling_subtitle,
            files::recent_projects_list,
            files::recent_projects_remember,
            files::recent_projects_forget,
            media::media_probe,
            media::media_prepare_playback,
            media::extract_frames,
            media::create_contact_sheet,
            media::analyze_scenes,
            media::extract_waveform,
            media::burn_in_frame,
            media::sample_color,
            media_tracks::media_inspect_streams,
            media_tracks::media_extract_subtitle,
            media_tracks::media_extract_fonts,
            media_tracks::media_export_video,
            fonts::list_system_fonts,
            fonts::resolve_font,
            fonts::resolve_fonts,
            fonts::register_embedded_fonts,
            rag_commands::rag_ingest,
            rag_commands::rag_search,
            rag_commands::rag_list_sources,
            rag_commands::rag_remove_source,
            rag_commands::rag_clear,
            docs_commands::extract_document,
            secrets::secret_set,
            secrets::secret_get,
            secrets::secret_delete,
            secrets::secret_available,
            toolchain::media_engine_status,
            toolchain::media_engine_check_update,
            toolchain::media_engine_install_update,
        ])
        .run(tauri::generate_context!());
    match result {
        Ok(()) => logging::log("shutdown: clean"),
        Err(error) => {
            logging::log(format!("fatal: {error}"));
            eprintln!("Subtitle Agent failed to start: {error}");
        }
    }
}
