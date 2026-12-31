use crate::docker::{
    aggregate_compose_stacks, is_valid_docker_id, is_valid_image_ref, is_valid_project_name,
    parse_container_detail, parse_containers, parse_images, parse_networks, DockerClient,
    DockerError,
};
use crate::ws;
use axum::body::Body;
use axum::extract::ws::WebSocketUpgrade;
use axum::extract::{Path as AxumPath, Query, State};
use axum::http::{HeaderMap, Request, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::Arc;

pub struct DockerState {
    pub client: DockerClient,
}

impl DockerState {
    pub fn new(docker_socket: PathBuf) -> Self {
        Self {
            client: DockerClient::new(docker_socket),
        }
    }
}

#[derive(Serialize)]
struct ErrorEnvelope<'a> {
    code: &'a str,
    message: String,
}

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
pub struct PullQuery {
    pub image: String,
}

#[derive(Deserialize)]
pub struct CreateContainerReq {
    pub image: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub restart_policy: String,
    #[serde(default)]
    pub ports: Vec<String>,
    #[serde(default)]
    pub binds: Vec<String>,
    #[serde(default)]
    pub env: Vec<String>,
}

pub fn build_router(state: Arc<DockerState>) -> Router {
    Router::new()
        .route("/status", get(get_status))
        .route("/containers", get(list_containers).post(create_container))
        .route(
            "/containers/{id}",
            get(inspect_container).delete(remove_container),
        )
        .route("/containers/{id}/{action}", post(container_action))
        .route("/containers/{id}/logs", get(ws_container_logs))
        .route("/containers/{id}/exec", get(ws_container_exec))
        .route("/images", get(list_images))
        .route("/images/pull", get(ws_pull_image))
        .route("/images/{id}", delete(remove_image))
        .route("/networks", get(list_networks))
        .route("/compose", get(list_compose))
        .route("/compose/{project}/{action}", post(compose_action))
        .route("/prune", post(prune_unused))
        .layer(middleware::from_fn(require_sight_context))
        .with_state(state)
}

/// 强制校验宿主 `sightd` 注入的会话上下文头，拒绝未经过宿主鉴权的直接调用。
async fn require_sight_context(req: Request<Body>, next: Next) -> Response {
    let headers: &HeaderMap = req.headers();
    let app_id = headers
        .get("x-sight-app-id")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let user = headers
        .get("x-sight-user")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let sid = headers
        .get("x-sight-session-id")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");

    if app_id != "docker" || user.trim().is_empty() || sid.trim().is_empty() {
        return api_error(
            StatusCode::FORBIDDEN,
            "forbidden",
            "Missing or invalid Sight host context headers",
        );
    }

    next.run(req).await
}

fn api_error(status: StatusCode, code: &'static str, message: impl Into<String>) -> Response {
    (
        status,
        Json(ErrorEnvelope {
            code,
            message: message.into(),
        }),
    )
        .into_response()
}

fn docker_error_response(err: DockerError) -> Response {
    match err {
        DockerError::Unavailable(msg) => api_error(StatusCode::BAD_GATEWAY, "bad_gateway", msg),
        DockerError::NotFound(msg) => api_error(StatusCode::NOT_FOUND, "not_found", msg),
        DockerError::Conflict(msg) => api_error(StatusCode::CONFLICT, "conflict", msg),
        DockerError::BadRequest(msg) => api_error(StatusCode::BAD_REQUEST, "invalid_input", msg),
        DockerError::Upstream(msg) => api_error(StatusCode::BAD_GATEWAY, "bad_gateway", msg),
    }
}

async fn get_status(State(state): State<Arc<DockerState>>) -> Response {
    let info = match state.client.get_json("/info").await {
        Ok(v) => v,
        Err(DockerError::Unavailable(msg)) => {
            return Json(json!({
                "running": false,
                "reason": msg,
                "containers_total": 0,
                "containers_running": 0,
                "images_total": 0,
                "networks_total": 0,
                "compose_total": 0,
            }))
            .into_response();
        }
        Err(err) => return docker_error_response(err),
    };

    let containers_raw = state
        .client
        .get_json("/containers/json?all=1")
        .await
        .unwrap_or(Value::Array(Vec::new()));
    let networks_raw = state
        .client
        .get_json("/networks")
        .await
        .unwrap_or(Value::Array(Vec::new()));
    let stacks = aggregate_compose_stacks(&containers_raw);

    Json(json!({
        "running": true,
        "version": info.get("ServerVersion").and_then(Value::as_str).unwrap_or(""),
        "storage_driver": info.get("Driver").and_then(Value::as_str).unwrap_or(""),
        "docker_root": info.get("DockerRootDir").and_then(Value::as_str).unwrap_or(""),
        "containers_total": info.get("Containers").and_then(Value::as_u64).unwrap_or(0),
        "containers_running": info.get("ContainersRunning").and_then(Value::as_u64).unwrap_or(0),
        "images_total": info.get("Images").and_then(Value::as_u64).unwrap_or(0),
        "networks_total": networks_raw.as_array().map_or(0, Vec::len),
        "compose_total": stacks.len(),
    }))
    .into_response()
}

async fn list_containers(State(state): State<Arc<DockerState>>) -> Response {
    match state.client.get_json("/containers/json?all=1").await {
        Ok(val) => Json(json!({ "containers": parse_containers(&val) })).into_response(),
        Err(err) => docker_error_response(err),
    }
}

async fn create_container(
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
        if host_p.parse::<u16>().is_err() || cont_p.parse::<u16>().is_err() {
            return api_error(
                StatusCode::BAD_REQUEST,
                "invalid_input",
                "Port numbers must be valid 1-65535 integers",
            );
        }
        let key = format!("{cont_p}/{proto}");
        exposed_ports.insert(key.clone(), json!({}));
        port_bindings.insert(key, json!([{ "HostPort": host_p }]));
    }

    let mut binds = Vec::new();
    for raw in &req.binds {
        let entry = raw.trim();
        if entry.is_empty() {
            continue;
        }
        if entry.contains("..") || !entry.starts_with('/') || !entry.contains(':') {
            return api_error(
                StatusCode::BAD_REQUEST,
                "invalid_input",
                "Volume bind must be /host/path:/container/path",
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

    let payload = json!({
        "Image": image,
        "Env": env,
        "ExposedPorts": exposed_ports,
        "HostConfig": {
            "Binds": binds,
            "PortBindings": port_bindings,
            "RestartPolicy": { "Name": restart_policy }
        }
    });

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
        return docker_error_response(err);
    }
    Json(json!({ "ok": true, "id": id })).into_response()
}

async fn inspect_container(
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

async fn container_action(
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
    let endpoint = match action.as_str() {
        "start" => format!("/containers/{id}/start"),
        "stop" => format!("/containers/{id}/stop"),
        "restart" => format!("/containers/{id}/restart"),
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

async fn remove_container(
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

async fn list_images(State(state): State<Arc<DockerState>>) -> Response {
    match state.client.get_json("/images/json").await {
        Ok(val) => Json(json!({ "images": parse_images(&val) })).into_response(),
        Err(err) => docker_error_response(err),
    }
}

async fn remove_image(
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

async fn list_networks(State(state): State<Arc<DockerState>>) -> Response {
    match state.client.get_json("/networks").await {
        Ok(val) => Json(json!({ "networks": parse_networks(&val) })).into_response(),
        Err(err) => docker_error_response(err),
    }
}

async fn list_compose(State(state): State<Arc<DockerState>>) -> Response {
    match state.client.get_json("/containers/json?all=1").await {
        Ok(val) => Json(json!({ "stacks": aggregate_compose_stacks(&val) })).into_response(),
        Err(err) => docker_error_response(err),
    }
}

async fn compose_action(
    State(state): State<Arc<DockerState>>,
    AxumPath((project, action)): AxumPath<(String, String)>,
) -> Response {
    if !is_valid_project_name(&project) {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "Invalid Compose project name",
        );
    }
    if !matches!(action.as_str(), "start" | "stop" | "restart") {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "Unsupported Compose action",
        );
    }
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
    for cid in &targets {
        if state
            .client
            .post_json(&format!("/containers/{cid}/{action}"), None)
            .await
            .is_ok()
        {
            affected += 1;
        }
    }
    Json(json!({
        "ok": true,
        "project": project,
        "action": action,
        "affected": affected,
        "total": targets.len(),
    }))
    .into_response()
}

async fn prune_unused(State(state): State<Arc<DockerState>>) -> Response {
    let c_res = state.client.post_json("/containers/prune", None).await;
    let i_res = state.client.post_json("/images/prune", None).await;
    let mut reclaimed: u64 = 0;
    if let Ok(v) = c_res {
        reclaimed =
            reclaimed.saturating_add(v.get("SpaceReclaimed").and_then(Value::as_u64).unwrap_or(0));
    }
    if let Ok(v) = i_res {
        reclaimed =
            reclaimed.saturating_add(v.get("SpaceReclaimed").and_then(Value::as_u64).unwrap_or(0));
    }
    Json(json!({ "ok": true, "reclaimed_bytes": reclaimed })).into_response()
}

async fn ws_pull_image(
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

async fn ws_container_logs(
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

async fn ws_container_exec(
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

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::Method;
    use http_body_util::BodyExt;
    use tokio::net::UnixListener;

    async fn spawn_mock_docker() -> (PathBuf, tokio::task::JoinHandle<()>) {
        let dir = std::env::temp_dir().join(format!(
            "sight-docker-mock-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let sock = dir.join("docker.sock");
        let listener = UnixListener::bind(&sock).unwrap();

        let mock_app = Router::new()
            .route(
                "/info",
                get(|| async {
                    Json(json!({
                        "ServerVersion": "27.5.1",
                        "Driver": "overlay2",
                        "DockerRootDir": "/opt/docker",
                        "Containers": 2,
                        "ContainersRunning": 1,
                        "Images": 1
                    }))
                }),
            )
            .route(
                "/containers/json",
                get(|| async {
                    Json(json!([
                        {
                            "Id": "abcdef1234567890",
                            "Names": ["/web-app"],
                            "Image": "nginx:alpine",
                            "State": "running",
                            "Status": "Up 2 hours",
                            "Created": 1735600000,
                            "Ports": [{ "PrivatePort": 80, "PublicPort": 8080, "Type": "tcp" }],
                            "Labels": {
                                "com.docker.compose.project": "media",
                                "com.docker.compose.service": "web",
                                "com.docker.compose.project.working_dir": "/opt/compose/media"
                            }
                        }
                    ]))
                }),
            )
            .route(
                "/containers/{id}/json",
                get(|| async {
                    Json(json!({
                        "Id": "abcdef1234567890",
                        "Name": "/web-app",
                        "Config": {
                            "Image": "nginx:alpine",
                            "Cmd": ["nginx", "-g", "daemon off;"],
                            "Env": ["TZ=Asia/Shanghai", "DB_PASSWORD=supersecret"]
                        },
                        "State": { "Status": "running" },
                        "HostConfig": { "RestartPolicy": { "Name": "unless-stopped" } },
                        "Mounts": [{ "Source": "/opt/web", "Destination": "/usr/share/nginx/html", "RW": false }],
                        "NetworkSettings": { "Networks": { "bridge": { "IPAddress": "172.17.0.2" } } }
                    }))
                }),
            )
            .route(
                "/containers/create",
                post(|| async { Json(json!({ "Id": "new1234567890" })) }),
            )
            .route(
                "/containers/prune",
                post(|| async { Json(json!({ "SpaceReclaimed": 1024 })) }),
            )
            .route(
                "/images/prune",
                post(|| async { Json(json!({ "SpaceReclaimed": 2048 })) }),
            )
            .route(
                "/containers/{id}/start",
                post(|| async { StatusCode::NO_CONTENT }),
            )
            .route(
                "/containers/{id}",
                delete(|| async { StatusCode::NO_CONTENT }),
            )
            .route(
                "/images/json",
                get(|| async {
                    Json(json!([
                        {
                            "Id": "sha256:1122334455667788",
                            "RepoTags": ["nginx:alpine"],
                            "Size": 45000000,
                            "Created": 1735600000
                        }
                    ]))
                }),
            )
            .route("/images/{id}", delete(|| async { StatusCode::OK }))
            .route(
                "/networks",
                get(|| async {
                    Json(json!([
                        {
                            "Id": "net1234567890abc",
                            "Name": "bridge",
                            "Driver": "bridge",
                            "Scope": "local",
                            "Internal": false,
                            "Containers": { "abcdef1234567890": {} }
                        }
                    ]))
                }),
            );

        let handle = tokio::spawn(async move {
            let _ = axum::serve(listener, mock_app).await;
        });
        (sock, handle)
    }

    async fn send_req(
        app: &Router,
        method: Method,
        uri: &str,
        with_ctx: bool,
    ) -> (StatusCode, Value) {
        let dir = std::env::temp_dir().join(format!(
            "sight-docker-app-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let app_sock = dir.join("app.sock");
        let listener = UnixListener::bind(&app_sock).unwrap();
        let app_clone = app.clone();
        let srv = tokio::spawn(async move {
            let _ = axum::serve(listener, app_clone).await;
        });

        let stream = tokio::net::UnixStream::connect(&app_sock).await.unwrap();
        let io = hyper_util::rt::TokioIo::new(stream);
        let (mut sender, conn) = hyper::client::conn::http1::handshake(io).await.unwrap();
        tokio::spawn(async move {
            let _ = conn.await;
        });

        let mut req = hyper::Request::builder()
            .method(method)
            .uri(uri)
            .header("Host", "localhost");
        if with_ctx {
            req = req
                .header("x-sight-app-id", "docker")
                .header("x-sight-user", "root")
                .header("x-sight-session-id", "sess-1");
        }
        let resp = sender
            .send_request(
                req.body(http_body_util::Full::new(bytes::Bytes::new()))
                    .unwrap(),
            )
            .await
            .unwrap();
        let status = resp.status();
        let bytes = resp.into_body().collect().await.unwrap().to_bytes();
        srv.abort();
        let _ = std::fs::remove_dir_all(&dir);
        let json = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        (status, json)
    }

    #[tokio::test]
    async fn rejects_missing_sight_context_headers() {
        let (sock, handle) = spawn_mock_docker().await;
        let app = build_router(Arc::new(DockerState::new(sock.clone())));

        let (status, body) = send_req(&app, Method::GET, "/status", false).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        assert_eq!(body["code"], "forbidden");

        handle.abort();
        let _ = std::fs::remove_dir_all(sock.parent().unwrap());
    }

    #[tokio::test]
    async fn lists_and_controls_docker_resources_safely() {
        let (sock, handle) = spawn_mock_docker().await;
        let app = build_router(Arc::new(DockerState::new(sock.clone())));

        let (status, st) = send_req(&app, Method::GET, "/status", true).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(st["running"], true);
        assert_eq!(st["compose_total"], 1);

        let (status, list) = send_req(&app, Method::GET, "/containers", true).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(list["containers"][0]["name"], "web-app");
        assert_eq!(list["containers"][0]["compose_project"], "media");

        let (status, act) =
            send_req(&app, Method::POST, "/containers/abcdef123456/start", true).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(act["ok"], true);

        let (status, bad) = send_req(&app, Method::POST, "/containers/..bad/start", true).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(bad["code"], "invalid_input");

        let (status, imgs) = send_req(&app, Method::GET, "/images", true).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(imgs["images"][0]["repo_tags"][0], "nginx:alpine");

        let (status, nets) = send_req(&app, Method::GET, "/networks", true).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(nets["networks"][0]["name"], "bridge");

        let (status, comp) = send_req(&app, Method::GET, "/compose", true).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(comp["stacks"][0]["project"], "media");
        assert_eq!(comp["stacks"][0]["running"], 1);

        let (status, detail) =
            send_req(&app, Method::GET, "/containers/abcdef1234567890", true).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(detail["restart_policy"], "unless-stopped");
        assert_eq!(detail["env"][1], "DB_PASSWORD=***");

        let (status, comp_act) = send_req(&app, Method::POST, "/compose/media/start", true).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(comp_act["affected"], 1);

        let (status, pruned) = send_req(&app, Method::POST, "/prune", true).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(pruned["reclaimed_bytes"], 3072);

        handle.abort();
        let _ = std::fs::remove_dir_all(sock.parent().unwrap());
    }
}
