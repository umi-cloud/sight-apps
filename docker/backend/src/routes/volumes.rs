use super::{api_error, docker_error_response, DockerState};
use crate::docker::{is_valid_docker_id, is_valid_resource_name, parse_volumes};
use axum::extract::{Path as AxumPath, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Arc;

#[derive(Deserialize)]
pub struct CreateVolumeReq {
    pub name: String,
    #[serde(default)]
    pub driver: String,
}

pub async fn list_volumes(State(state): State<Arc<DockerState>>) -> Response {
    match state.client.get_json("/volumes").await {
        Ok(val) => Json(json!({ "volumes": parse_volumes(&val) })).into_response(),
        Err(err) => docker_error_response(err),
    }
}

pub async fn create_volume(
    State(state): State<Arc<DockerState>>,
    Json(req): Json<CreateVolumeReq>,
) -> Response {
    let name = req.name.trim();
    if !is_valid_resource_name(name) {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "Invalid volume name",
        );
    }
    let driver = match req.driver.trim() {
        "" => "local",
        d if is_valid_resource_name(d) => d,
        _ => {
            return api_error(
                StatusCode::BAD_REQUEST,
                "invalid_input",
                "Invalid volume driver",
            );
        }
    };
    let payload = json!({ "Name": name, "Driver": driver });
    match state
        .client
        .post_json("/volumes/create", Some(&payload))
        .await
    {
        Ok(val) => Json(json!({
            "ok": true,
            "name": val.get("Name").and_then(Value::as_str).unwrap_or(name),
        }))
        .into_response(),
        Err(err) => docker_error_response(err),
    }
}

pub async fn remove_volume(
    State(state): State<Arc<DockerState>>,
    AxumPath(name): AxumPath<String>,
) -> Response {
    if !is_valid_docker_id(&name) {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "Invalid volume name",
        );
    }
    match state
        .client
        .delete_path(&format!("/volumes/{name}?force=1"))
        .await
    {
        Ok(()) => Json(json!({ "ok": true, "name": name })).into_response(),
        Err(err) => docker_error_response(err),
    }
}
