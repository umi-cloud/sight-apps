use super::containers::ForceQuery;
use super::{api_error, docker_error_response, DockerState};
use crate::docker::{
    is_valid_docker_id, is_valid_image_ref, is_valid_search_term, normalize_search_term,
    parse_image_inspect, parse_image_search, parse_images, percent_encode_query, ImageSearchItem,
};
use crate::ws;
use axum::extract::ws::WebSocketUpgrade;
use axum::extract::{Path as AxumPath, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;
use tokio::net::TcpStream;
use tokio::process::Command;

const DEFAULT_LOCAL_PROXY: &str = "127.0.0.1:7890";
const DEFAULT_HUB_SEARCH_API: &str = "https://hub.docker.com/v2/search/repositories/";
const MAX_PROXY_SEARCH_BYTES: usize = 2 * 1024 * 1024;

#[derive(Deserialize)]
pub struct PullQuery {
    pub image: String,
}

pub async fn inspect_image(
    State(state): State<Arc<DockerState>>,
    Query(query): Query<PullQuery>,
) -> Response {
    let image = query.image.trim();
    if !is_valid_image_ref(image) {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "Invalid image reference",
        );
    }
    let encoded = percent_encode_query(image);
    match state
        .client
        .get_json(&format!("/images/{encoded}/json"))
        .await
    {
        Ok(val) => Json(parse_image_inspect(&val)).into_response(),
        Err(err) => docker_error_response(err),
    }
}

#[derive(Deserialize)]
pub struct ImageSearchQuery {
    pub term: String,
    #[serde(default = "default_search_limit")]
    pub limit: u32,
}

fn default_search_limit() -> u32 {
    20
}

pub async fn list_images(State(state): State<Arc<DockerState>>) -> Response {
    match state.client.get_json("/images/json").await {
        Ok(val) => Json(json!({ "images": parse_images(&val) })).into_response(),
        Err(err) => docker_error_response(err),
    }
}

/// 当本机存在可用代理（如 HomeProxy `127.0.0.1:7890`）时，优先经代理检索 Docker Hub v2 API，
/// 规避 `dockerd` `/images/search` 忽略 `registry-mirrors` 且直连 `index.docker.io` 被阻断的问题。
async fn search_via_local_proxy(term: &str, limit: u32) -> Option<Vec<ImageSearchItem>> {
    let proxy_raw =
        std::env::var("SIGHT_DOCKER_SEARCH_PROXY").unwrap_or_else(|_| DEFAULT_LOCAL_PROXY.into());
    let proxy_addr = proxy_raw.trim();
    if proxy_addr.is_empty()
        || proxy_addr
            .bytes()
            .any(|b| b.is_ascii_control() || b.is_ascii_whitespace())
    {
        return None;
    }

    let probe_addr = proxy_addr
        .strip_prefix("http://")
        .or_else(|| proxy_addr.strip_prefix("https://"))
        .unwrap_or(proxy_addr)
        .split('/')
        .next()
        .unwrap_or("");
    if probe_addr.is_empty() {
        return None;
    }

    if !matches!(
        tokio::time::timeout(Duration::from_millis(250), TcpStream::connect(probe_addr)).await,
        Ok(Ok(_))
    ) {
        return None;
    }

    let api_base = std::env::var("SIGHT_DOCKER_SEARCH_API_BASE")
        .unwrap_or_else(|_| DEFAULT_HUB_SEARCH_API.into());
    let encoded_term = percent_encode_query(term);
    let url = format!("{api_base}?query={encoded_term}&page_size={limit}");
    let proxy_url = if proxy_addr.contains("://") {
        proxy_addr.to_string()
    } else {
        format!("http://{proxy_addr}")
    };

    let mut cmd = Command::new("curl");
    cmd.env_clear()
        .env("PATH", "/usr/sbin:/usr/bin:/sbin:/bin")
        .args([
            "-fsSL",
            "--proxy",
            &proxy_url,
            "--connect-timeout",
            "6",
            "--max-time",
            "12",
            "--",
            &url,
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    let output = match tokio::time::timeout(Duration::from_secs(14), cmd.output()).await {
        Ok(Ok(out)) if out.status.success() && out.stdout.len() <= MAX_PROXY_SEARCH_BYTES => out,
        _ => return None,
    };

    let parsed: Value = serde_json::from_slice(&output.stdout).ok()?;
    Some(parse_image_search(&parsed))
}

pub async fn search_images(
    State(state): State<Arc<DockerState>>,
    Query(query): Query<ImageSearchQuery>,
) -> Response {
    let term = normalize_search_term(&query.term);
    if !is_valid_search_term(&term) {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "Invalid image search term",
        );
    }
    let limit = query.limit.clamp(1, 50);
    if let Some(results) = search_via_local_proxy(&term, limit).await {
        return Json(json!({ "results": results })).into_response();
    }
    let encoded_term = percent_encode_query(&term);
    let path = format!("/images/search?term={encoded_term}&limit={limit}");
    match state.client.get_json(&path).await {
        Ok(val) => Json(json!({ "results": parse_image_search(&val) })).into_response(),
        Err(err) => docker_error_response(err),
    }
}

pub async fn remove_image(
    State(state): State<Arc<DockerState>>,
    AxumPath(id): AxumPath<String>,
    Query(query): Query<ForceQuery>,
) -> Response {
    if !is_valid_docker_id(&id) {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "Invalid image identifier",
        );
    }
    let path = if query.force {
        format!("/images/{id}?force=1")
    } else {
        format!("/images/{id}")
    };
    match state.client.delete_path(&path).await {
        Ok(()) => Json(json!({ "ok": true, "id": id })).into_response(),
        Err(err) => docker_error_response(err),
    }
}

pub async fn ws_pull_image(
    State(state): State<Arc<DockerState>>,
    Query(query): Query<PullQuery>,
    ws_upgrade: WebSocketUpgrade,
) -> Response {
    let image = query.image.trim().to_string();
    if !is_valid_image_ref(&image) {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "Invalid image reference",
        );
    }
    let client = state.client.clone();
    ws_upgrade.on_upgrade(move |socket| ws::stream_image_pull(socket, client, image))
}
