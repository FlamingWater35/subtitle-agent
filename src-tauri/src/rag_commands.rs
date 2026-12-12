use tauri::State;

use crate::rag::{RagChunk, RagHit, RagSourceInfo};
use crate::state::AppState;

#[tauri::command]
pub fn rag_ingest(
    state: State<'_, AppState>,
    source: RagSourceInfo,
    chunks: Vec<RagChunk>,
) -> Result<(), String> {
    state
        .rag
        .ingest(&source, &chunks)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn rag_search(
    state: State<'_, AppState>,
    query: String,
    query_embedding: Option<Vec<f64>>,
    top_k: Option<usize>,
    chapter_hint: Option<String>,
    source_ids: Option<Vec<String>>,
) -> Result<Vec<RagHit>, String> {
    state
        .rag
        .search(
            &query,
            query_embedding.as_deref(),
            top_k.unwrap_or(5).clamp(1, 30),
            chapter_hint.as_deref(),
            &source_ids.unwrap_or_default(),
        )
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn rag_list_sources(state: State<'_, AppState>) -> Result<Vec<RagSourceInfo>, String> {
    state.rag.list_sources().map_err(|error| error.to_string())
}

#[tauri::command]
pub fn rag_remove_source(state: State<'_, AppState>, source_id: String) -> Result<(), String> {
    state
        .rag
        .remove_source(&source_id)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn rag_clear(state: State<'_, AppState>) -> Result<(), String> {
    state.rag.clear().map_err(|error| error.to_string())
}
