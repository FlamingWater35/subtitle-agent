use std::{
    io::Read,
    path::{Path, PathBuf},
};

use serde::Serialize;

use crate::state::FileRef;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtractedSection {
    pub title: String,
    pub text: String,
    pub index: u32,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtractedDocument {
    pub file: FileRef,
    pub format: String,
    pub text: String,
    pub sections: Vec<ExtractedSection>,
    pub warnings: Vec<String>,
}

pub fn extract(path: &Path, file: FileRef) -> anyhow::Result<ExtractedDocument> {
    let extension = path
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let mut warnings = Vec::new();
    let text = match extension.as_str() {
        "txt" | "md" | "markdown" => {
            let bytes = std::fs::read(path)?;
            let (decoded, _, _) = crate::files::decode_text(&bytes);
            decoded
        }
        "epub" => extract_epub(path, &mut warnings)?,
        "pdf" => {
            let bytes = std::fs::read(path)?;
            pdf_extract::extract_text_from_mem(&bytes)
                .map_err(|error| anyhow::anyhow!("Could not read this PDF: {error}"))?
        }
        other => {
            warnings.push(format!(
                "Unsupported document format “{other}”. Imported as plain UTF-8 text."
            ));
            let bytes = std::fs::read(path)?;
            let (decoded, _, _) = crate::files::decode_text(&bytes);
            decoded
        }
    };

    let sections = split_sections(&text);
    Ok(ExtractedDocument {
        file,
        format: match extension.as_str() {
            "txt" | "md" | "markdown" => extension,
            "epub" => "epub".to_string(),
            "pdf" => "pdf".to_string(),
            _ => "unknown".to_string(),
        },
        text,
        sections,
        warnings,
    })
}

fn extract_epub(path: &Path, warnings: &mut Vec<String>) -> anyhow::Result<String> {
    let file = std::fs::File::open(path)?;
    let mut archive = zip::ZipArchive::new(file)?;
    let mut names: Vec<String> = archive.file_names().map(ToOwned::to_owned).collect();
    names.sort();
    let mut chapters = Vec::new();
    for name in names {
        let lower = name.to_ascii_lowercase();
        if !(lower.ends_with(".xhtml") || lower.ends_with(".html") || lower.ends_with(".htm")) {
            continue;
        }
        let mut entry = archive.by_name(&name)?;
        let mut html = String::new();
        if entry.read_to_string(&mut html).is_ok() {
            let text = strip_html(&html);
            if !text.trim().is_empty() {
                chapters.push(text);
            }
        }
    }
    if chapters.is_empty() {
        warnings.push("The EPUB had no readable HTML chapters.".to_string());
    }
    Ok(chapters.join("\n\n"))
}

fn strip_html(html: &str) -> String {
    let mut output = String::with_capacity(html.len() / 3);
    let mut in_tag = false;
    let mut in_script = false;
    let mut tag = String::new();
    for character in html.chars() {
        if in_tag {
            tag.push(character);
            if character == '>' {
                in_tag = false;
                let lower = tag.to_ascii_lowercase();
                if lower.starts_with("<script") || lower.starts_with("<style") {
                    in_script = true;
                }
                if lower.starts_with("</script") || lower.starts_with("</style") {
                    in_script = false;
                }
                if lower.starts_with("</p") || lower.starts_with("<br") || lower.starts_with("</h")
                {
                    output.push('\n');
                }
                tag.clear();
            }
            continue;
        }
        if character == '<' {
            in_tag = true;
            tag.push(character);
        } else if !in_script {
            output.push(character);
        }
    }
    let decoded = output
        .replace("&nbsp;", " ")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'");
    decoded
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

fn split_sections(text: &str) -> Vec<ExtractedSection> {
    let mut sections: Vec<ExtractedSection> = Vec::new();
    let mut title = "Opening".to_string();
    let mut buffer = String::new();
    for line in text.lines() {
        let trimmed = line.trim();
        let is_heading = trimmed.starts_with('#')
            || ((trimmed.to_ascii_lowercase().starts_with("chapter ")
                || trimmed.to_ascii_lowercase().starts_with("prologue")
                || trimmed.to_ascii_lowercase().starts_with("epilogue"))
                && trimmed.len() < 90);
        if is_heading {
            if !buffer.trim().is_empty() {
                sections.push(ExtractedSection {
                    title: title.clone(),
                    text: buffer.trim().to_string(),
                    index: sections.len() as u32,
                });
                buffer.clear();
            }
            title = trimmed.trim_start_matches('#').trim().to_string();
        } else {
            buffer.push_str(line);
            buffer.push('\n');
        }
    }
    if !buffer.trim().is_empty() {
        sections.push(ExtractedSection {
            title,
            text: buffer.trim().to_string(),
            index: sections.len() as u32,
        });
    }
    if sections.is_empty() && !text.trim().is_empty() {
        sections.push(ExtractedSection {
            title: "Document".to_string(),
            text: text.trim().to_string(),
            index: 0,
        });
    }
    sections
}

#[allow(dead_code)]
pub fn extension_of(path: &PathBuf) -> String {
    path.extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
}
