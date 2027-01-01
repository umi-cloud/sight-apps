use super::containers::ForceQuery;
use super::{api_error, docker_error_response, DockerState};
use crate::docker::{
    is_valid_docker_id, is_valid_image_ref, is_valid_search_term, parse_image_search, parse_images,
};
use crate::ws;
use axum::extract::ws::WebSocketUpgrade;
use axum::extract::{Path as AxumPath, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::json;
use std::sync::Arc;

#[derive(Deserialize)]
pub struct PullQuery {
    pub image: String,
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

pub async fn search_images(
    State(state): State<Arc<DockerState>>,
    Query(query): Query<ImageSearchQuery>,
) -> Response {
    let term = query.term.trim();
    if !is_valid_search_term(term) {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "Invalid image search term",
        );
    }
    let limit = query.limit.clamp(1, 50);
    let encoded_term = term.replace(' ', "%20");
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
