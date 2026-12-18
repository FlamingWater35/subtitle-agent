use std::{collections::BTreeMap, path::PathBuf, sync::Arc};

use fontdb::{Database, Source};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::state::AppState;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FontAsset {
    pub family: String,
    pub style: String,
    pub url: String,
    pub source: String,
    pub path: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FontResolution {
    pub requested: String,
    pub resolved: Option<FontAsset>,
    pub fallback_used: bool,
    pub warning: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EmbeddedFont {
    pub name: String,
    pub bytes: Vec<u8>,
}

fn database() -> Database {
    let mut database = Database::new();
    database.load_system_fonts();
    database
}

fn style_name(face: &fontdb::FaceInfo) -> String {
    let weight = match face.weight {
        fontdb::Weight::THIN => "Thin",
        fontdb::Weight::EXTRA_LIGHT => "ExtraLight",
        fontdb::Weight::LIGHT => "Light",
        fontdb::Weight::NORMAL => "Regular",
        fontdb::Weight::MEDIUM => "Medium",
        fontdb::Weight::SEMIBOLD => "SemiBold",
        fontdb::Weight::BOLD => "Bold",
        fontdb::Weight::EXTRA_BOLD => "ExtraBold",
        fontdb::Weight::BLACK => "Black",
        _ => "Regular",
    };
    let slant = match face.style {
        fontdb::Style::Normal => "",
        fontdb::Style::Italic => " Italic",
        fontdb::Style::Oblique => " Oblique",
    };
    format!("{weight}{slant}")
}

fn family_name(face: &fontdb::FaceInfo) -> Option<String> {
    face.families.first().map(|(family, _)| family.clone())
}

#[tauri::command]
pub async fn list_system_fonts() -> Vec<FontFamily> {
    tauri::async_runtime::spawn_blocking(|| {
        let database = database();
        let mut families: BTreeMap<String, Vec<String>> = BTreeMap::new();
        for face in database.faces() {
            if let Some(family) = family_name(face) {
                families.entry(family).or_default().push(style_name(face));
            }
        }
        families
            .into_iter()
            .map(|(family, mut styles)| {
                styles.sort();
                styles.dedup();
                FontFamily { family, styles }
            })
            .collect()
    })
    .await
    .unwrap_or_default()
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FontFamily {
    pub family: String,
    pub styles: Vec<String>,
}

fn resolve_family(state: &AppState, requested: &str) -> FontResolution {
    let database = database();
    let needle = requested.to_lowercase();
    let mut found: Option<(String, PathBuf)> = None;
    for face in database.faces() {
        let matches = face
            .families
            .iter()
            .any(|(family, _)| family.to_lowercase() == needle);
        if !matches {
            continue;
        }
        if let Source::File(path) = &face.source {
            found = Some((
                family_name(face).unwrap_or_else(|| requested.to_string()),
                path.clone(),
            ));
            break;
        }
    }
    let Some((family, path)) = found else {
        return FontResolution {
            requested: requested.to_string(),
            resolved: None,
            fallback_used: true,
            warning: Some(format!(
                "“{requested}” is not installed. libass will use its bundled fallback font."
            )),
        };
    };
    let key = state.registry.insert_font(family.clone(), path.clone());
    FontResolution {
        requested: requested.to_string(),
        resolved: Some(FontAsset {
            family: family.clone(),
            style: "Regular".to_string(),
            url: format!(
                "{}/fonts/{}/{}",
                state.server.base_url, state.server.token, key
            ),
            source: "system".to_string(),
            path: Some(path.to_string_lossy().to_string()),
        }),
        fallback_used: false,
        warning: None,
    }
}

#[tauri::command]
pub fn resolve_font(state: State<'_, AppState>, family: String) -> FontResolution {
    resolve_family(&state, &family)
}

#[tauri::command]
pub fn resolve_fonts(state: State<'_, AppState>, families: Vec<String>) -> Vec<FontResolution> {
    families
        .iter()
        .map(|family| resolve_family(&state, family))
        .collect()
}

#[tauri::command]
pub fn register_embedded_fonts(
    state: State<'_, AppState>,
    fonts: Vec<EmbeddedFont>,
) -> Result<Vec<FontAsset>, String> {
    let directory = state.data_dir.join("cache").join("fonts");
    std::fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
    let mut assets = Vec::new();
    for font in fonts {
        let safe: String = font
            .name
            .chars()
            .map(|character| {
                if character.is_ascii_alphanumeric() || character == '.' || character == '-' {
                    character
                } else {
                    '_'
                }
            })
            .collect();
        let path = directory.join(format!("{}-{safe}", uuid::Uuid::new_v4()));
        std::fs::write(&path, &font.bytes).map_err(|error| error.to_string())?;
        let family = font
            .name
            .rsplit_once('.')
            .map(|(stem, _)| stem)
            .unwrap_or(&font.name)
            .to_string();
        let key = state.registry.insert_font(family.clone(), path.clone());
        assets.push(FontAsset {
            family,
            style: "Regular".to_string(),
            url: format!(
                "{}/fonts/{}/{}",
                state.server.base_url, state.server.token, key
            ),
            source: "embedded".to_string(),
            path: Some(path.to_string_lossy().to_string()),
        });
    }
    Ok(assets)
}

#[allow(dead_code)]
fn source_path(source: &Source) -> Option<Arc<PathBuf>> {
    match source {
        Source::File(path) => Some(Arc::new(path.clone())),
        _ => None,
    }
}
