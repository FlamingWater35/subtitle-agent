use std::{ops::RangeInclusive, sync::Arc};

use axum::{
    body::Body,
    extract::{Path, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
    Router,
};
use serde::Serialize;
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio_util::io::ReaderStream;

use crate::state::MediaRegistry;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerInfo {
    pub base_url: String,
    pub token: String,
}

#[derive(Clone)]
struct ServerState {
    token: String,
    registry: Arc<MediaRegistry>,
}

pub async fn start(registry: Arc<MediaRegistry>) -> anyhow::Result<ServerInfo> {
    let token = uuid::Uuid::new_v4().simple().to_string();
    let state = ServerState {
        token: token.clone(),
        registry,
    };
    let app = Router::new()
        .route("/stream/{token}/{id}", get(stream).head(stream_head))
        .route("/fonts/{token}/{key}", get(font))
        .with_state(state);

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
    let address = listener.local_addr()?;
    tauri::async_runtime::spawn(async move {
        if let Err(error) = axum::serve(listener, app).await {
            eprintln!("media server stopped: {error}");
        }
    });

    Ok(ServerInfo {
        base_url: format!("http://127.0.0.1:{}", address.port()),
        token,
    })
}

fn authorized(state: &ServerState, token: &str) -> bool {
    token.as_bytes() == state.token.as_bytes()
}

async fn stream(
    State(state): State<ServerState>,
    Path((token, id)): Path<(String, String)>,
    headers: HeaderMap,
) -> Response {
    if !authorized(&state, &token) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let Some(media) = state.registry.media(&id) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Ok(metadata) = tokio::fs::metadata(&media.path).await else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let size = metadata.len();
    let mime = if media.mime.is_empty() {
        mime_guess::from_path(&media.path)
            .first_or_octet_stream()
            .essence_str()
            .to_string()
    } else {
        media.mime.clone()
    };

    let requested = headers
        .get(header::RANGE)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| parse_range(value, size));

    let Ok(mut file) = tokio::fs::File::open(&media.path).await else {
        return StatusCode::NOT_FOUND.into_response();
    };

    let (start, end, status) = match requested {
        Some(range) => {
            let start = *range.start();
            let end = *range.end();
            if file.seek(std::io::SeekFrom::Start(start)).await.is_err() {
                return StatusCode::INTERNAL_SERVER_ERROR.into_response();
            }
            (start, end, StatusCode::PARTIAL_CONTENT)
        }
        None => (0, size.saturating_sub(1), StatusCode::OK),
    };
    let content_length = if size == 0 {
        0
    } else {
        end.saturating_sub(start) + 1
    };

    let mut response = Response::new(Body::empty());
    *response.status_mut() = status;
    let response_headers = response.headers_mut();
    response_headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_str(&mime)
            .unwrap_or(HeaderValue::from_static("application/octet-stream")),
    );
    response_headers.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    response_headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response_headers.insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        HeaderValue::from_static("*"),
    );
    if let Ok(value) = HeaderValue::from_str(&content_length.to_string()) {
        response_headers.insert(header::CONTENT_LENGTH, value);
    }
    if status == StatusCode::PARTIAL_CONTENT {
        if let Ok(value) = HeaderValue::from_str(&format!("bytes {start}-{end}/{size}")) {
            response_headers.insert(header::CONTENT_RANGE, value);
        }
    }

    if size == 0 {
        return response;
    }
    let limited = file.take(content_length);
    *response.body_mut() = Body::from_stream(ReaderStream::new(limited));
    response
}

async fn stream_head(
    State(state): State<ServerState>,
    Path((token, id)): Path<(String, String)>,
) -> Response {
    if !authorized(&state, &token) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let Some(media) = state.registry.media(&id) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Ok(metadata) = tokio::fs::metadata(&media.path).await else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let mut response = StatusCode::OK.into_response();
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_str(&media.mime).unwrap_or(HeaderValue::from_static("video/mp4")),
    );
    headers.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    if let Ok(value) = HeaderValue::from_str(&metadata.len().to_string()) {
        headers.insert(header::CONTENT_LENGTH, value);
    }
    response
}

async fn font(
    State(state): State<ServerState>,
    Path((token, key)): Path<(String, String)>,
) -> Response {
    if !authorized(&state, &token) {
        return StatusCode::NOT_FOUND.into_response();
    }
    let Some(path) = state.registry.font(&key) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Ok(bytes) = tokio::fs::read(&path).await else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let mime = mime_guess::from_path(&path).first_or_octet_stream();
    (
        [
            (header::CONTENT_TYPE, mime.essence_str().to_string()),
            (header::ACCESS_CONTROL_ALLOW_ORIGIN, "*".to_string()),
            (header::CACHE_CONTROL, "public, max-age=86400".to_string()),
        ],
        bytes,
    )
        .into_response()
}

pub fn parse_range(value: &str, size: u64) -> Option<RangeInclusive<u64>> {
    if size == 0 {
        return None;
    }
    let spec = value.strip_prefix("bytes=")?;
    if spec.contains(',') {
        return None;
    }
    let (start, end) = spec.split_once('-')?;
    if start.is_empty() {
        let suffix: u64 = end.trim().parse().ok()?;
        if suffix == 0 {
            return None;
        }
        let suffix = suffix.min(size);
        return Some((size - suffix)..=(size - 1));
    }
    let start: u64 = start.trim().parse().ok()?;
    if start >= size {
        return None;
    }
    let end = if end.trim().is_empty() {
        size - 1
    } else {
        end.trim().parse::<u64>().ok()?.min(size - 1)
    };
    if end < start {
        return None;
    }
    Some(start..=end)
}

#[cfg(test)]
mod tests {
    use super::parse_range;

    #[test]
    fn parses_open_and_closed_ranges() {
        assert_eq!(parse_range("bytes=0-99", 1000), Some(0..=99));
        assert_eq!(parse_range("bytes=500-", 1000), Some(500..=999));
        assert_eq!(parse_range("bytes=-100", 1000), Some(900..=999));
        assert_eq!(parse_range("bytes=900-2000", 1000), Some(900..=999));
    }

    #[test]
    fn rejects_invalid_ranges() {
        assert_eq!(parse_range("bytes=1000-", 1000), None);
        assert_eq!(parse_range("bytes=0-99,200-299", 1000), None);
        assert_eq!(parse_range("items=0-1", 1000), None);
        assert_eq!(parse_range("bytes=-0", 1000), None);
        assert_eq!(parse_range("bytes=0-0", 0), None);
    }
}
