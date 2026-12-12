use tauri::State;

use crate::documents::{extract, ExtractedDocument};
use crate::state::AppState;

#[tauri::command]
pub fn extract_document(
    state: State<'_, AppState>,
    r#ref: String,
) -> Result<ExtractedDocument, String> {
    let path = state.path_of(&r#ref).map_err(|error| error.to_string())?;
    let file = state
        .remember_file(&path)
        .map_err(|error| error.to_string())?;
    extract(&path, file).map_err(|error| error.to_string())
}
