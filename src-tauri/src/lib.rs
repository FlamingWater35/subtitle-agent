#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod docs_commands;
mod documents;
mod files;
mod fonts;
mod media;
mod media_server;
mod rag;
mod rag_commands;
mod secrets;
mod state;

use std::sync::Arc;

use tauri::Manager;

use state::{AppState, MediaRegistry};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_http::init())
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            let registry = Arc::new(MediaRegistry::default());
            let server = tauri::async_runtime::block_on(media_server::start(registry.clone()))?;
            let state = AppState::new(data_dir, registry, server)?;
            app.manage(state);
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
            media::extract_frames,
            media::create_contact_sheet,
            media::analyze_scenes,
            media::extract_waveform,
            media::burn_in_frame,
            media::sample_color,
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
        ])
        .run(tauri::generate_context!())
        .expect("error while running Subtitle Agent");
}
