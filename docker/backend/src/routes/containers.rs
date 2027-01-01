use super::{api_error, docker_error_response, DockerState};
use crate::docker::{
    is_valid_docker_id, is_valid_image_ref, parse_container_detail, parse_container_stats,
    parse_containers, parse_device_mapping,
};
use crate::ws;
use axum::extract::ws::WebSocketUpgrade;
use axum::extract::{Path as AxumPath, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Arc;

#[derive(Deserialize, Default)]
pub struct ForceQuery {
    #[serde(default)]
    pub force: bool,
}

#[derive(Deserialize, Default)]
pub struct LogsQuery {
    #[serde(default = "default_tail")]
    pub tail: u32,
}

fn default_tail() -> u32 {
    200
}

#[derive(Deserialize, Default)]
pub struct ExecQuery {
    #[serde(default)]
    pub shell: Option<String>,
}

#[derive(Deserialize)]
pub struct CreateContainerReq {
    pub image: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub restart_policy: String,
    #[serde(default)]
    pub network_mode: String,
    #[serde(default)]
    pub privileged: bool,
    #[serde(default)]
    pub memory_mb: Option<u64>,
    #[serde(default)]
    pub cpus: Option<f64>,
    #[serde(default)]
    pub devices: Vec<String>,
    #[serde(default)]
    pub cmd: Vec<String>,
    #[serde(default)]
    pub ports: Vec<String>,
    #[serde(default)]
    pub binds: Vec<String>,
    #[serde(default)]
    pub env: Vec<String>,
}

pub async fn list_containers(State(state): State<Arc<DockerState>>) -> Response {
    match state.client.get_json("/containers/json?all=1").await {
        Ok(val) => Json(json!({ "containers": parse_containers(&val) })).into_response(),
        Err(err) => docker_error_response(err),
    }
}

pub async fn create_container(
    State(state): State<Arc<DockerState>>,
    Json(req): Json<CreateContainerReq>,
) -> Response {
    let image = req.image.trim();
    if !is_valid_image_ref(image) {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "Invalid image reference",
        );
    }
    let name = req.name.trim();
    if !name.is_empty() && !is_valid_docker_id(name) {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "Invalid container name",
        );
    }
    let restart_policy = match req.restart_policy.as_str() {
        "" | "no" => "no",
        "always" => "always",
        "unless-stopped" => "unless-stopped",
        "on-failure" => "on-failure",
        _ => {
            return api_error(
                StatusCode::BAD_REQUEST,
                "invalid_input",
                "Unsupported restart policy",
            );
        }
    };

    let mut exposed_ports = serde_json::Map::new();
    let mut port_bindings = serde_json::Map::new();
    for raw in &req.ports {
        let entry = raw.trim();
        if entry.is_empty() {
            continue;
        }
        let Some((host_p, rest)) = entry.split_once(':') else {
            return api_error(
                StatusCode::BAD_REQUEST,
                "invalid_input",
                "Port mapping must be host_port:container_port[/tcp|udp]",
            );
        };
        let (cont_p, proto) = match rest.split_once('/') {
            Some((p, pr)) if pr == "tcp" || pr == "udp" => (p, pr),
            Some(_) => {
                return api_error(
                    StatusCode::BAD_REQUEST,
                    "invalid_input",
                    "Port protocol must be tcp or udp",
                );
            }
            None => (rest, "tcp"),
        };
        let host_num = host_p.parse::<u16>().unwrap_or(0);
        let cont_num = cont_p.parse::<u16>().unwrap_or(0);
        if host_num == 0 || cont_num == 0 {
            return api_error(
                StatusCode::BAD_REQUEST,
                "invalid_input",
                "Port numbers must be valid 1-65535 integers",
            );
        }
        let key = format!("{cont_num}/{proto}");
        exposed_ports.insert(key.clone(), json!({}));
        port_bindings.insert(key, json!([{ "HostPort": host_num.to_string() }]));
    }

    let mut binds = Vec::new();
    for raw in &req.binds {
        let entry = raw.trim();
        if entry.is_empty() {
            continue;
        }
        if entry.contains("..") || !entry.contains(':') {
            return api_error(
                StatusCode::BAD_REQUEST,
                "invalid_input",
                "Volume bind must be /host/path:/container/path or volume_name:/container/path",
            );
        }
        binds.push(entry.to_string());
    }

    let env: Vec<String> = req
        .env
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| s.contains('='))
        .collect();

    let network_mode = req.network_mode.trim();
    if !network_mode.is_empty() && !is_valid_docker_id(network_mode) {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "Invalid network_mode value",
        );
    }

    let mut device_entries = Vec::new();
    for raw in &req.devices {
        let entry = raw.trim();
        if entry.is_empty() {
            continue;
        }
        let Some(dev) = parse_device_mapping(entry) else {
            return api_error(
                StatusCode::BAD_REQUEST,
                "invalid_input",
                "Device mapping must be /dev/path[:/dev/container_path[:rwm]]",
            );
        };
        device_entries.push(json!({
            "PathOnHost": dev.host,
            "PathInContainer": dev.container,
            "CgroupPermissions": dev.permissions
        }));
    }

    let mut host_config = json!({
        "Binds": binds,
        "PortBindings": port_bindings,
        "RestartPolicy": { "Name": restart_policy },
        "Privileged": req.privileged
    });
    if !network_mode.is_empty() {
        host_config["NetworkMode"] = json!(network_mode);
    }
    if let Some(mb) = req.memory_mb {
        if !(4..=1_048_576).contains(&mb) {
            return api_error(
                StatusCode::BAD_REQUEST,
                "invalid_input",
                "Memory limit must be between 4 MiB and 1048576 MiB",
            );
        }
        host_config["Memory"] = json!(mb * 1024 * 1024);
    }
    if let Some(cpus) = req.cpus {
        if !cpus.is_finite() || cpus <= 0.0 || cpus > 128.0 {
            return api_error(
                StatusCode::BAD_REQUEST,
                "invalid_input",
                "CPU limit must be greater than 0 and at most 128",
            );
        }
        let nano_cpus = (cpus * 1_000_000_000.0).round() as i64;
        if nano_cpus <= 0 {
            return api_error(
                StatusCode::BAD_REQUEST,
                "invalid_input",
                "CPU limit is too small",
            );
        }
        host_config["NanoCpus"] = json!(nano_cpus);
    }
    if !device_entries.is_empty() {
        host_config["Devices"] = json!(device_entries);
    }

    let mut payload = json!({
        "Image": image,
        "Env": env,
        "ExposedPorts": exposed_ports,
        "HostConfig": host_config
    });
    let cmd_args: Vec<String> = req
        .cmd
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    if !cmd_args.is_empty() {
        payload["Cmd"] = json!(cmd_args);
    }

    let create_path = if name.is_empty() {
        "/containers/create".to_string()
    } else {
        format!("/containers/create?name={name}")
    };
    let created = match state.client.post_json(&create_path, Some(&payload)).await {
        Ok(v) => v,
        Err(err) => return docker_error_response(err),
    };
    let id = created
        .get("Id")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    if id.is_empty() {
        return api_error(
            StatusCode::BAD_GATEWAY,
            "bad_gateway",
            "Docker did not return created container id",
        );
    }
    if let Err(err) = state
        .client
        .post_json(&format!("/containers/{id}/start"), None)
        .await
    {
        // 启动失败自动回滚已创建的半成品容器，避免用户修正参数后重试同名容器报 409 Conflict
        let _ = state
            .client
            .delete_path(&format!("/containers/{id}?force=1"))
            .await;
        return docker_error_response(err);
    }
    Json(json!({ "ok": true, "id": id })).into_response()
}

pub async fn inspect_container(
    State(state): State<Arc<DockerState>>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    if !is_valid_docker_id(&id) {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "Invalid container identifier",
        );
    }
    match state
        .client
        .get_json(&format!("/containers/{id}/json"))
        .await
    {
        Ok(val) => Json(parse_container_detail(&val)).into_response(),
        Err(err) => docker_error_response(err),
    }
}

pub async fn container_stats(
    State(state): State<Arc<DockerState>>,
    AxumPath(id): AxumPath<String>,
) -> Response {
    if !is_valid_docker_id(&id) {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "Invalid container identifier",
        );
    }
    match state
        .client
        .get_json(&format!("/containers/{id}/stats?stream=false"))
        .await
    {
        Ok(val) => Json(parse_container_stats(&val)).into_response(),
        Err(err) => docker_error_response(err),
    }
}

pub async fn container_action(
    State(state): State<Arc<DockerState>>,
    AxumPath((id, action)): AxumPath<(String, String)>,
) -> Response {
    if !is_valid_docker_id(&id) {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "Invalid container identifier",
        );
    }
    // stop/restart 显式设置 5 秒宽限期，避免默认 10 秒刚好撞上 sightd UDS 10s 反代超时
    let endpoint = match action.as_str() {
        "start" => format!("/containers/{id}/start"),
        "stop" => format!("/containers/{id}/stop?t=5"),
        "restart" => format!("/containers/{id}/restart?t=5"),
        _ => {
            return api_error(
                StatusCode::BAD_REQUEST,
                "invalid_input",
                "Unsupported container action",
            );
        }
    };

    match state.client.post_json(&endpoint, None).await {
        Ok(_) => Json(json!({ "ok": true, "id": id, "action": action })).into_response(),
        Err(err) => docker_error_response(err),
    }
}

pub async fn remove_container(
    State(state): State<Arc<DockerState>>,
    AxumPath(id): AxumPath<String>,
    Query(query): Query<ForceQuery>,
) -> Response {
    if !is_valid_docker_id(&id) {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "Invalid container identifier",
        );
    }
    let path = if query.force {
        format!("/containers/{id}?force=1")
    } else {
        format!("/containers/{id}")
    };
    match state.client.delete_path(&path).await {
        Ok(()) => Json(json!({ "ok": true, "id": id })).into_response(),
        Err(err) => docker_error_response(err),
    }
}

pub async fn ws_container_logs(
    State(state): State<Arc<DockerState>>,
    AxumPath(id): AxumPath<String>,
    Query(query): Query<LogsQuery>,
    ws_upgrade: WebSocketUpgrade,
) -> Response {
    if !is_valid_docker_id(&id) {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "Invalid container identifier",
        );
    }
    let tail = query.tail.clamp(10, 2000);
    let client = state.client.clone();
    ws_upgrade.on_upgrade(move |socket| ws::stream_container_logs(socket, client, id, tail))
}

pub async fn ws_container_exec(
    State(state): State<Arc<DockerState>>,
    AxumPath(id): AxumPath<String>,
    Query(query): Query<ExecQuery>,
    ws_upgrade: WebSocketUpgrade,
) -> Response {
    if !is_valid_docker_id(&id) {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "Invalid container identifier",
        );
    }
    let shell = match query.shell.as_deref() {
        None | Some("/bin/sh") => "/bin/sh",
        Some("/bin/bash") => "/bin/bash",
        Some("/bin/ash") => "/bin/ash",
        Some(_) => {
            return api_error(
                StatusCode::BAD_REQUEST,
                "invalid_input",
                "Unsupported exec shell (allowed: /bin/sh, /bin/bash, /bin/ash)",
            );
        }
    };
    let client = state.client.clone();
    ws_upgrade.on_upgrade(move |socket| ws::stream_container_exec(socket, client, id, shell))
}
