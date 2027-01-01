use super::{api_error, docker_error_response, DockerState};
use crate::docker::{is_valid_docker_id, is_valid_resource_name, parse_networks};
use axum::extract::{Path as AxumPath, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Arc;

#[derive(Deserialize)]
pub struct CreateNetworkReq {
    pub name: String,
    #[serde(default)]
    pub driver: String,
    #[serde(default)]
    pub subnet: String,
    #[serde(default)]
    pub gateway: String,
}

pub async fn list_networks(State(state): State<Arc<DockerState>>) -> Response {
    match state.client.get_json("/networks").await {
        Ok(val) => Json(json!({ "networks": parse_networks(&val) })).into_response(),
        Err(err) => docker_error_response(err),
    }
}

pub async fn create_network(
    State(state): State<Arc<DockerState>>,
    Json(req): Json<CreateNetworkReq>,
) -> Response {
    let name = req.name.trim();
    if !is_valid_resource_name(name) {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "Invalid network name",
        );
    }
    let driver = match req.driver.trim() {
        "" => "bridge",
        d @ ("bridge" | "macvlan" | "ipvlan" | "overlay") => d,
        _ => {
            return api_error(
                StatusCode::BAD_REQUEST,
                "invalid_input",
                "Unsupported network driver",
            );
        }
    };
    let mut payload = json!({
        "Name": name,
        "Driver": driver,
    });
    let subnet = req.subnet.trim();
    let gateway = req.gateway.trim();
    if !subnet.is_empty() {
        let mut cfg = json!({ "Subnet": subnet });
        if !gateway.is_empty() {
            cfg["Gateway"] = json!(gateway);
        }
        payload["IPAM"] = json!({ "Config": [cfg] });
    }
    match state
        .client
        .post_json("/networks/create", Some(&payload))
        .await
    {
        Ok(val) => Json(json!({
            "ok": true,
            "id": val.get("Id").and_then(Value::as_str).unwrap_or_default(),
            "name": name,
        }))
        .into_response(),
        Err(err) => docker_error_response(err),
    }
}

pub async fn remove_network(
    State(state): State<Arc<DockerState>>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    if !is_valid_docker_id(&id) {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "Invalid network identifier",
        );
    }
    if matches!(id.as_str(), "bridge" | "host" | "none") {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "Built-in Docker networks cannot be removed",
        );
    }
    // 前端常传 64 位 hex ID，先 inspect 网络名称以确保内置网络保护实际生效
    if let Ok(detail) = state.client.get_json(&format!("/networks/{id}")).await {
        if let Some(net_name) = detail.get("Name").and_then(Value::as_str) {
            if matches!(net_name, "bridge" | "host" | "none") {
                return api_error(
                    StatusCode::BAD_REQUEST,
                    "invalid_input",
                    "Built-in Docker networks cannot be removed",
                );
            }
        }
    }
    match state.client.delete_path(&format!("/networks/{id}")).await {
        Ok(()) => Json(json!({ "ok": true, "id": id })).into_response(),
        Err(err) => docker_error_response(err),
    }
}
