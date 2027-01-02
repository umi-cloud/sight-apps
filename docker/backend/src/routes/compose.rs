use super::{api_error, docker_error_response, DockerState};
use crate::docker::{aggregate_compose_stacks, is_valid_project_name, parse_containers};
use crate::store;
use crate::ws;
use axum::extract::ws::WebSocketUpgrade;
use axum::extract::{Path as AxumPath, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::Duration;

#[derive(Deserialize)]
pub struct SaveComposeFileReq {
    pub project: String,
    pub content: String,
}

pub async fn list_compose(State(state): State<Arc<DockerState>>) -> Response {
    match state.client.get_json("/containers/json?all=1").await {
        Ok(val) => Json(json!({ "stacks": aggregate_compose_stacks(&val) })).into_response(),
        Err(err) => docker_error_response(err),
    }
}

pub async fn compose_action(
    State(state): State<Arc<DockerState>>,
    AxumPath((project, action)): AxumPath<(String, String)>,
) -> Response {
    if !is_valid_project_name(&project) {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "Invalid Compose project name (lowercase alphanumeric, '_' or '-', starting with alphanumeric)",
        );
    }
    let suffix = match action.as_str() {
        "start" => "start",
        "stop" => "stop?t=5",
        "restart" => "restart?t=5",
        _ => {
            return api_error(
                StatusCode::BAD_REQUEST,
                "invalid_input",
                "Unsupported Compose action",
            );
        }
    };

    let containers_raw = match state.client.get_json("/containers/json?all=1").await {
        Ok(v) => v,
        Err(err) => return docker_error_response(err),
    };
    let targets: Vec<String> = parse_containers(&containers_raw)
        .into_iter()
        .filter(|c| c.compose_project.as_deref() == Some(project.as_str()))
        .map(|c| c.id)
        .collect();
    if targets.is_empty() {
        return api_error(
            StatusCode::NOT_FOUND,
            "not_found",
            "Compose project not found",
        );
    }

    let mut affected = 0usize;
    let mut errors = Vec::new();
    for cid in &targets {
        match state
            .client
            .post_json(&format!("/containers/{cid}/{suffix}"), None)
            .await
        {
            Ok(_) => affected += 1,
            Err(err) => errors.push(format!("{cid}: {}", err.message())),
        }
    }

    if affected == 0 && !errors.is_empty() {
        return api_error(StatusCode::BAD_GATEWAY, "bad_gateway", errors.join("; "));
    }

    Json(json!({
        "ok": errors.is_empty(),
        "project": project,
        "action": action,
        "affected": affected,
        "total": targets.len(),
        "errors": errors,
    }))
    .into_response()
}

pub async fn list_compose_files(State(state): State<Arc<DockerState>>) -> Response {
    let dir = state.compose_dir.clone();
    let res = tokio::task::spawn_blocking(move || {
        let mut items: Vec<Value> = Vec::new();
        if let Ok(entries) = std::fs::read_dir(&dir) {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_string();
                if !is_valid_project_name(&name) {
                    continue;
                }
                let file_path = entry.path().join("compose.yaml");
                if let Ok(content) = std::fs::read_to_string(&file_path) {
                    items.push(json!({
                        "project": name,
                        "path": file_path.to_string_lossy(),
                        "content": content,
                    }));
                }
            }
        }
        items.sort_by(|a, b| {
            let pa = a.get("project").and_then(Value::as_str).unwrap_or("");
            let pb = b.get("project").and_then(Value::as_str).unwrap_or("");
            pa.cmp(pb)
        });
        items
    })
    .await;

    match res {
        Ok(items) => Json(json!({ "files": items })).into_response(),
        Err(e) => api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal_error",
            format!("Failed to list compose files: {e}"),
        ),
    }
}

pub async fn save_compose_file(
    State(state): State<Arc<DockerState>>,
    Json(req): Json<SaveComposeFileReq>,
) -> Response {
    let project = req.project.trim();
    if !is_valid_project_name(project) {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "Invalid Compose project name (lowercase alphanumeric, '_' or '-', starting with alphanumeric)",
        );
    }
    if req.content.trim().is_empty() || req.content.len() > 256 * 1024 {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "Compose YAML content must be non-empty and under 256 KiB",
        );
    }

    let _guard = state.compose_lock.lock().await;
    let file_path = state.compose_dir.join(project).join("compose.yaml");
    if let Err(e) = store::write_atomic(file_path.clone(), req.content.into_bytes()).await {
        return api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal_error",
            format!("Failed to save compose.yaml: {e}"),
        );
    }
    Json(json!({ "ok": true, "project": project, "path": file_path.to_string_lossy() }))
        .into_response()
}

pub async fn delete_compose_file(
    State(state): State<Arc<DockerState>>,
    AxumPath(project): AxumPath<String>,
) -> Response {
    if !is_valid_project_name(&project) {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "Invalid Compose project name",
        );
    }
    let _guard = state.compose_lock.lock().await;
    let dir = state.compose_dir.join(&project);
    let res = tokio::task::spawn_blocking(move || {
        if !dir.exists() {
            return Err(std::io::Error::new(
                std::io::ErrorKind::NotFound,
                "Compose file not found",
            ));
        }
        std::fs::remove_dir_all(&dir)
    })
    .await;

    match res {
        Ok(Ok(())) => Json(json!({ "ok": true, "project": project })).into_response(),
        Ok(Err(e)) if e.kind() == std::io::ErrorKind::NotFound => {
            api_error(StatusCode::NOT_FOUND, "not_found", "Compose file not found")
        }
        Ok(Err(e)) => api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal_error",
            format!("Failed to delete compose project directory: {e}"),
        ),
        Err(e) => api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal_error",
            format!("Delete task failed: {e}"),
        ),
    }
}

pub async fn down_compose_project(
    State(state): State<Arc<DockerState>>,
    AxumPath(project): AxumPath<String>,
) -> Response {
    if !is_valid_project_name(&project) {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "Invalid Compose project name",
        );
    }
    let file_path = state.compose_dir.join(&project).join("compose.yaml");
    if file_path.is_file() && ws::resolve_compose_command().is_some() {
        let mut cmd = match ws::build_compose_command(
            state.client.socket_path(),
            &project,
            &file_path,
            &["down"],
        ) {
            Ok(c) => c,
            Err(msg) => return api_error(StatusCode::BAD_GATEWAY, "bad_gateway", msg),
        };
        return match tokio::time::timeout(Duration::from_secs(60), cmd.output()).await {
            Ok(Ok(out)) if out.status.success() => {
                Json(json!({ "ok": true, "project": project })).into_response()
            }
            Ok(Ok(out)) => {
                let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
                api_error(
                    StatusCode::BAD_GATEWAY,
                    "bad_gateway",
                    if stderr.is_empty() {
                        "docker compose down failed".into()
                    } else {
                        stderr
                    },
                )
            }
            Ok(Err(e)) => api_error(
                StatusCode::BAD_GATEWAY,
                "bad_gateway",
                format!("Failed to execute compose down: {e}"),
            ),
            Err(_) => api_error(
                StatusCode::GATEWAY_TIMEOUT,
                "gateway_timeout",
                "docker compose down timed out",
            ),
        };
    }

    // 仅当确实不存在本地 compose.yaml 时，回退移除该项目下全部容器并如实统计失败
    let containers_raw = match state.client.get_json("/containers/json?all=1").await {
        Ok(v) => v,
        Err(err) => return docker_error_response(err),
    };
    let targets: Vec<String> = parse_containers(&containers_raw)
        .into_iter()
        .filter(|c| c.compose_project.as_deref() == Some(project.as_str()))
        .map(|c| c.id)
        .collect();
    if targets.is_empty() {
        return api_error(
            StatusCode::NOT_FOUND,
            "not_found",
            "Compose project not found",
        );
    }
    let mut removed = 0usize;
    let mut errors = Vec::new();
    for cid in &targets {
        match state
            .client
            .delete_path(&format!("/containers/{cid}?force=1"))
            .await
        {
            Ok(()) => removed += 1,
            Err(err) => errors.push(format!("{cid}: {}", err.message())),
        }
    }
    if removed == 0 && !errors.is_empty() {
        return api_error(StatusCode::BAD_GATEWAY, "bad_gateway", errors.join("; "));
    }
    Json(json!({
        "ok": errors.is_empty(),
        "project": project,
        "removed": removed,
        "total": targets.len(),
        "errors": errors,
    }))
    .into_response()
}

pub async fn deploy_compose_project(
    State(state): State<Arc<DockerState>>,
    AxumPath(project): AxumPath<String>,
) -> Response {
    if !is_valid_project_name(&project) {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "Invalid Compose project name",
        );
    }
    let file_path = state.compose_dir.join(&project).join("compose.yaml");
    if !file_path.is_file() {
        return api_error(StatusCode::NOT_FOUND, "not_found", "Compose file not found");
    }

    let mut cmd = match ws::build_compose_command(
        state.client.socket_path(),
        &project,
        &file_path,
        &["up", "-d"],
    ) {
        Ok(c) => c,
        Err(msg) => return api_error(StatusCode::BAD_GATEWAY, "bad_gateway", msg),
    };

    let output = match tokio::time::timeout(Duration::from_secs(60), cmd.output()).await {
        Ok(Ok(out)) => out,
        Ok(Err(e)) => {
            return api_error(
                StatusCode::BAD_GATEWAY,
                "bad_gateway",
                format!("Failed to execute docker compose: {e}"),
            );
        }
        Err(_) => {
            return api_error(
                StatusCode::GATEWAY_TIMEOUT,
                "gateway_timeout",
                "docker compose deploy timed out",
            );
        }
    };
    let combined = format!(
        "{}{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    if !output.status.success() {
        return api_error(
            StatusCode::BAD_GATEWAY,
            "bad_gateway",
            combined.trim().to_string(),
        );
    }
    Json(json!({ "ok": true, "project": project, "output": combined.trim() })).into_response()
}

pub async fn ws_deploy_compose(
    State(state): State<Arc<DockerState>>,
    AxumPath(project): AxumPath<String>,
    ws_upgrade: WebSocketUpgrade,
) -> Response {
    if !is_valid_project_name(&project) {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "Invalid Compose project name",
        );
    }
    let file_path = state.compose_dir.join(&project).join("compose.yaml");
    if !file_path.is_file() {
        return api_error(StatusCode::NOT_FOUND, "not_found", "Compose file not found");
    }
    let client = state.client.clone();
    ws_upgrade.on_upgrade(move |socket| {
        ws::stream_compose_cmd(socket, client, project, file_path, "deploy")
    })
}

pub async fn ws_down_compose(
    State(state): State<Arc<DockerState>>,
    AxumPath(project): AxumPath<String>,
    ws_upgrade: WebSocketUpgrade,
) -> Response {
    if !is_valid_project_name(&project) {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "Invalid Compose project name",
        );
    }
    let file_path = state.compose_dir.join(&project).join("compose.yaml");
    if !file_path.is_file() {
        return api_error(StatusCode::NOT_FOUND, "not_found", "Compose file not found");
    }
    let client = state.client.clone();
    ws_upgrade.on_upgrade(move |socket| {
        ws::stream_compose_cmd(socket, client, project, file_path, "down")
    })
}
