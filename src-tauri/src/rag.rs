use std::{
    collections::HashMap,
    path::Path,
    sync::{Mutex, MutexGuard},
};

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};

use crate::state::now_ms;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RagChunk {
    pub id: String,
    pub source_id: String,
    pub source_name: String,
    pub chapter_title: String,
    pub chunk_index: u32,
    pub text: String,
    pub token_estimate: u32,
    pub embedding: Option<Vec<f64>>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RagSourceInfo {
    pub id: String,
    pub name: String,
    pub format: String,
    pub chunk_count: u32,
    pub indexed_at: i64,
    pub warnings: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RagHit {
    pub chunk: RagChunk,
    pub score: f64,
    pub lexical_score: f64,
    pub vector_score: Option<f64>,
}

pub struct RagDb {
    connection: Mutex<Connection>,
}

impl RagDb {
    pub fn open(path: impl AsRef<Path>) -> anyhow::Result<Self> {
        let connection = Connection::open(path)?;
        connection.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             CREATE TABLE IF NOT EXISTS sources (
               id TEXT PRIMARY KEY,
               name TEXT NOT NULL,
               format TEXT NOT NULL,
               chunk_count INTEGER NOT NULL,
               indexed_at INTEGER NOT NULL,
               warnings TEXT NOT NULL
             );
             CREATE TABLE IF NOT EXISTS chunks (
               id TEXT PRIMARY KEY,
               source_id TEXT NOT NULL,
               source_name TEXT NOT NULL,
               chapter_title TEXT NOT NULL,
               chunk_index INTEGER NOT NULL,
               text TEXT NOT NULL,
               token_estimate INTEGER NOT NULL,
               embedding TEXT
             );
             CREATE INDEX IF NOT EXISTS chunks_source ON chunks(source_id);
             CREATE VIRTUAL TABLE IF NOT EXISTS chunks_fts USING fts5(chunk_id UNINDEXED, text);",
        )?;
        Ok(Self {
            connection: Mutex::new(connection),
        })
    }

    fn lock(&self) -> anyhow::Result<MutexGuard<'_, Connection>> {
        self.connection
            .lock()
            .map_err(|_| anyhow::anyhow!("The source index is busy."))
    }

    pub fn ingest(&self, source: &RagSourceInfo, chunks: &[RagChunk]) -> anyhow::Result<()> {
        let mut connection = self.lock()?;
        let transaction = connection.transaction()?;
        transaction.execute(
            "DELETE FROM chunks_fts WHERE chunk_id IN (SELECT id FROM chunks WHERE source_id = ?1)",
            params![source.id],
        )?;
        transaction.execute(
            "DELETE FROM chunks WHERE source_id = ?1",
            params![source.id],
        )?;
        for chunk in chunks {
            let embedding = chunk
                .embedding
                .as_ref()
                .map(serde_json::to_string)
                .transpose()?;
            transaction.execute(
                "INSERT OR REPLACE INTO chunks
                 (id, source_id, source_name, chapter_title, chunk_index, text, token_estimate, embedding)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![
                    chunk.id,
                    chunk.source_id,
                    chunk.source_name,
                    chunk.chapter_title,
                    chunk.chunk_index,
                    chunk.text,
                    chunk.token_estimate,
                    embedding
                ],
            )?;
            transaction.execute(
                "INSERT INTO chunks_fts (chunk_id, text) VALUES (?1, ?2)",
                params![chunk.id, chunk.text],
            )?;
        }
        transaction.execute(
            "INSERT INTO sources (id, name, format, chunk_count, indexed_at, warnings)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)
             ON CONFLICT(id) DO UPDATE SET
               name = excluded.name,
               format = excluded.format,
               chunk_count = excluded.chunk_count,
               indexed_at = excluded.indexed_at,
               warnings = excluded.warnings",
            params![
                source.id,
                source.name,
                source.format,
                source.chunk_count,
                source.indexed_at,
                serde_json::to_string(&source.warnings)?
            ],
        )?;
        transaction.commit()?;
        Ok(())
    }

    pub fn list_sources(&self) -> anyhow::Result<Vec<RagSourceInfo>> {
        let connection = self.lock()?;
        let mut statement = connection.prepare(
            "SELECT id, name, format, chunk_count, indexed_at, warnings FROM sources ORDER BY indexed_at DESC",
        )?;
        let rows = statement.query_map([], |row| {
            let warnings: String = row.get(5)?;
            Ok(RagSourceInfo {
                id: row.get(0)?,
                name: row.get(1)?,
                format: row.get(2)?,
                chunk_count: row.get(3)?,
                indexed_at: row.get(4)?,
                warnings: serde_json::from_str(&warnings).unwrap_or_default(),
            })
        })?;
        rows.collect::<Result<Vec<_>, _>>().map_err(Into::into)
    }

    pub fn remove_source(&self, source_id: &str) -> anyhow::Result<()> {
        let mut connection = self.lock()?;
        let transaction = connection.transaction()?;
        transaction.execute(
            "DELETE FROM chunks_fts WHERE chunk_id IN (SELECT id FROM chunks WHERE source_id = ?1)",
            params![source_id],
        )?;
        transaction.execute(
            "DELETE FROM chunks WHERE source_id = ?1",
            params![source_id],
        )?;
        transaction.execute("DELETE FROM sources WHERE id = ?1", params![source_id])?;
        transaction.commit()?;
        Ok(())
    }

    pub fn clear(&self) -> anyhow::Result<()> {
        let connection = self.lock()?;
        connection
            .execute_batch("DELETE FROM chunks_fts; DELETE FROM chunks; DELETE FROM sources;")?;
        Ok(())
    }

    pub fn search(
        &self,
        query: &str,
        query_embedding: Option<&[f64]>,
        top_k: usize,
        chapter_hint: Option<&str>,
        source_ids: &[String],
    ) -> anyhow::Result<Vec<RagHit>> {
        let connection = self.lock()?;
        let mut rows = lexical_rows(&connection, query, top_k.saturating_mul(6).max(20))?;
        if rows.is_empty() {
            rows = recent_rows(&connection, top_k.saturating_mul(6).max(20))?;
        }
        if let Some(hint) = chapter_hint {
            let needle = hint.to_lowercase();
            let matching: Vec<_> = rows
                .iter()
                .filter(|row| row.chunk.chapter_title.to_lowercase().contains(&needle))
                .cloned()
                .collect();
            if !matching.is_empty() {
                rows = matching;
            }
        }
        if !source_ids.is_empty() {
            rows.retain(|row| source_ids.contains(&row.chunk.source_id));
        }

        let vector_scores = match query_embedding {
            Some(embedding) if !embedding.is_empty() => {
                let mut scores = HashMap::new();
                for row in &rows {
                    if let Some(candidate) = row.chunk.embedding.as_deref() {
                        if candidate.len() == embedding.len() {
                            scores.insert(row.chunk.id.clone(), cosine(embedding, candidate));
                        }
                    }
                }
                Some(scores)
            }
            _ => None,
        };

        let mut ranked: Vec<RagHit> = rows
            .into_iter()
            .map(|row| {
                let lexical = row.score;
                let vector = vector_scores
                    .as_ref()
                    .and_then(|scores| scores.get(&row.chunk.id).copied());
                RagHit {
                    chunk: row.chunk,
                    score: lexical,
                    lexical_score: lexical,
                    vector_score: vector,
                }
            })
            .collect();

        if let Some(scores) = vector_scores {
            let mut lexical_order: Vec<String> =
                ranked.iter().map(|hit| hit.chunk.id.clone()).collect();
            let mut vector_order: Vec<(String, f64)> = scores.into_iter().collect();
            vector_order.sort_by(|a, b| b.1.total_cmp(&a.1));
            lexical_order.truncate(top_k.saturating_mul(4));
            let mut fused = HashMap::new();
            for (index, id) in lexical_order.iter().enumerate() {
                *fused.entry(id.clone()).or_insert(0.0) += 1.0 / (60.0 + index as f64 + 1.0);
            }
            for (index, (id, _)) in vector_order.iter().enumerate() {
                *fused.entry(id.clone()).or_insert(0.0) += 1.0 / (60.0 + index as f64 + 1.0);
            }
            for hit in &mut ranked {
                hit.score = *fused.get(&hit.chunk.id).unwrap_or(&hit.score);
            }
            ranked.sort_by(|a, b| b.score.total_cmp(&a.score));
        } else {
            ranked.sort_by(|a, b| b.score.total_cmp(&a.score));
        }
        ranked.truncate(top_k);
        Ok(ranked)
    }
}

#[derive(Clone)]
struct LexicalRow {
    chunk: RagChunk,
    score: f64,
}

fn lexical_rows(
    connection: &Connection,
    query: &str,
    limit: usize,
) -> anyhow::Result<Vec<LexicalRow>> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return recent_rows(connection, limit);
    }
    let terms: Vec<String> = trimmed
        .split_whitespace()
        .map(|term| term.replace('"', ""))
        .filter(|term| !term.is_empty())
        .map(|term| format!("\"{term}\""))
        .collect();
    if terms.is_empty() {
        return recent_rows(connection, limit);
    }
    let fts_query = terms.join(" OR ");
    let mut statement = match connection.prepare(
        "SELECT c.id, c.source_id, c.source_name, c.chapter_title, c.chunk_index, c.text,
                c.token_estimate, c.embedding, bm25(chunks_fts) AS rank
         FROM chunks_fts JOIN chunks c ON c.id = chunks_fts.chunk_id
         WHERE chunks_fts MATCH ?1
         ORDER BY rank
         LIMIT ?2",
    ) {
        Ok(statement) => statement,
        Err(_) => return like_rows(connection, trimmed, limit),
    };
    let mapped = statement.query_map(params![fts_query, limit as i64], map_chunk_row);
    let rows = match mapped {
        Ok(rows) => rows.collect::<Result<Vec<_>, _>>(),
        Err(_) => return like_rows(connection, trimmed, limit),
    };
    let mut output = Vec::new();
    for row in rows? {
        let mut row = row;
        let rank: f64 = row.score;
        row.score = (-rank).max(0.0) + 0.001;
        output.push(row);
    }
    if output.is_empty() {
        return like_rows(connection, trimmed, limit);
    }
    Ok(output)
}

fn like_rows(
    connection: &Connection,
    query: &str,
    limit: usize,
) -> anyhow::Result<Vec<LexicalRow>> {
    let pattern = format!("%{}%", query.replace('%', "\\%").replace('_', "\\_"));
    let mut statement = connection.prepare(
        "SELECT id, source_id, source_name, chapter_title, chunk_index, text, token_estimate, embedding, 0.0
         FROM chunks WHERE text LIKE ?1 ESCAPE '\\' LIMIT ?2",
    )?;
    let rows = statement.query_map(params![pattern, limit as i64], map_chunk_row)?;
    let mut output = Vec::new();
    for row in rows {
        let mut row = row?;
        row.score = 0.01;
        output.push(row);
    }
    Ok(output)
}

fn recent_rows(connection: &Connection, limit: usize) -> anyhow::Result<Vec<LexicalRow>> {
    let mut statement = connection.prepare(
        "SELECT id, source_id, source_name, chapter_title, chunk_index, text, token_estimate, embedding, 0.0
         FROM chunks ORDER BY rowid DESC LIMIT ?1",
    )?;
    let rows = statement.query_map(params![limit as i64], map_chunk_row)?;
    let mut output = Vec::new();
    for row in rows {
        let mut row = row?;
        row.score = 0.001;
        output.push(row);
    }
    Ok(output)
}

fn map_chunk_row(row: &rusqlite::Row<'_>) -> rusqlite::Result<LexicalRow> {
    let embedding: Option<String> = row.get(7)?;
    let chunk = RagChunk {
        id: row.get(0)?,
        source_id: row.get(1)?,
        source_name: row.get(2)?,
        chapter_title: row.get(3)?,
        chunk_index: row.get(4)?,
        text: row.get(5)?,
        token_estimate: row.get(6)?,
        embedding: embedding.and_then(|value| serde_json::from_str(&value).ok()),
    };
    Ok(LexicalRow {
        chunk,
        score: row.get(8)?,
    })
}

fn cosine(a: &[f64], b: &[f64]) -> f64 {
    let mut dot = 0.0;
    let mut norm_a = 0.0;
    let mut norm_b = 0.0;
    for (left, right) in a.iter().zip(b) {
        dot += left * right;
        norm_a += left * left;
        norm_b += right * right;
    }
    if norm_a == 0.0 || norm_b == 0.0 {
        0.0
    } else {
        dot / (norm_a.sqrt() * norm_b.sqrt())
    }
}

#[allow(dead_code)]
fn source_exists(connection: &Connection, id: &str) -> anyhow::Result<bool> {
    Ok(connection
        .query_row("SELECT 1 FROM sources WHERE id = ?1", params![id], |_| {
            Ok(())
        })
        .optional()?
        .is_some())
}

#[allow(dead_code)]
fn touched() -> i64 {
    now_ms()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chunk(id: &str, source_id: &str, text: &str) -> RagChunk {
        RagChunk {
            id: id.to_string(),
            source_id: source_id.to_string(),
            source_name: "novel.txt".to_string(),
            chapter_title: "Chapter 1".to_string(),
            chunk_index: 0,
            text: text.to_string(),
            token_estimate: 20,
            embedding: None,
        }
    }

    fn test_database() -> RagDb {
        let directory = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target");
        std::fs::create_dir_all(&directory).unwrap();
        let path = directory.join(format!("rag-test-{}.sqlite", uuid::Uuid::new_v4()));
        RagDb::open(path).unwrap()
    }

    #[test]
    fn ingests_and_finds_exact_names_with_fts() {
        let database = test_database();
        let source = RagSourceInfo {
            id: "source-1".to_string(),
            name: "novel.txt".to_string(),
            format: "txt".to_string(),
            chunk_count: 2,
            indexed_at: now_ms(),
            warnings: Vec::new(),
        };
        database
            .ingest(
                &source,
                &[
                    chunk("a", "source-1", "Akira waits on platform three."),
                    chunk("b", "source-1", "Mika answers the railway bell."),
                ],
            )
            .unwrap();

        let hits = database.search("Akira", None, 5, None, &[]).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].chunk.id, "a");

        database
            .ingest(
                &source,
                &[chunk(
                    "c",
                    "source-1",
                    "Akira returns after the last train.",
                )],
            )
            .unwrap();
        let hits = database.search("Akira", None, 5, None, &[]).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].chunk.id, "c");
        assert_eq!(database.list_sources().unwrap()[0].chunk_count, 2);
    }

    #[test]
    fn honors_source_and_chapter_filters() {
        let database = test_database();
        let mut first = chunk("a", "source-1", "Akira and the midnight train.");
        first.chapter_title = "Prologue".to_string();
        let mut second = chunk("b", "source-2", "Akira in the epilogue.");
        second.source_name = "other.txt".to_string();
        second.chapter_title = "Epilogue".to_string();
        let source_1 = RagSourceInfo {
            id: "source-1".to_string(),
            name: "novel.txt".to_string(),
            format: "txt".to_string(),
            chunk_count: 1,
            indexed_at: now_ms(),
            warnings: Vec::new(),
        };
        let source_2 = RagSourceInfo {
            id: "source-2".to_string(),
            name: "other.txt".to_string(),
            format: "txt".to_string(),
            chunk_count: 1,
            indexed_at: now_ms(),
            warnings: Vec::new(),
        };
        database.ingest(&source_1, &[first]).unwrap();
        database.ingest(&source_2, &[second]).unwrap();

        let hits = database
            .search(
                "Akira",
                None,
                5,
                Some("Epilogue"),
                &["source-2".to_string()],
            )
            .unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].chunk.source_id, "source-2");
    }
}
