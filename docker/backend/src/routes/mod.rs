mod compose;
mod containers;
mod images;
mod networks;
mod settings;
mod volumes;

use crate::docker::{aggregate_compose_stacks, DockerClient, DockerError};
use crate::ws;
use axum::body::Body;
use axum::extract::State;
use axum::http::{HeaderMap, Request, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use serde::Serialize;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::Arc;
use tokio::sync::Mutex;

pub struct DockerState {
    pub client: DockerClient,
    pub daemon_json_path: PathBuf,
    pub compose_dir: PathBuf,
    pub daemon_init_script: PathBuf,
    pub settings_lock: Mutex<()>,
    pub compose_lock: Mutex<()>,
    pub daemon_lock: Arc<Mutex<()>>,
}

impl DockerState {
    pub fn new(docker_socket: PathBuf) -> Self {
        let daemon_json_path = std::env::var("SIGHT_DOCKER_DAEMON_JSON")
            .map(PathBuf::from)
            .unwrap_or_else(|_| PathBuf::from("/etc/docker/daemon.json"));
        let compose_dir = std::env::var("SIGHT_DOCKER_COMPOSE_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|_| PathBuf::from("/etc/sight-docker"));
        let daemon_init_script = std::env::var("SIGHT_DOCKER_INIT_SCRIPT")
            .map(PathBuf::from)
            .unwrap_or_else(|_| PathBuf::from("/etc/init.d/dockerd"));
        Self::with_all_paths(
            docker_socket,
            daemon_json_path,
            compose_dir,
            daemon_init_script,
        )
    }

    pub fn with_all_paths(
        docker_socket: PathBuf,
        daemon_json_path: PathBuf,
        compose_dir: PathBuf,
        daemon_init_script: PathBuf,
    ) -> Self {
        Self {
            client: DockerClient::new(docker_socket),
            daemon_json_path,
            compose_dir,
            daemon_init_script,
            settings_lock: Mutex::new(()),
            compose_lock: Mutex::new(()),
            daemon_lock: Arc::new(Mutex::new(())),
        }
    }
}

#[derive(Serialize)]
struct ErrorEnvelope<'a> {
    code: &'a str,
    message: String,
}

pub fn build_router(state: Arc<DockerState>) -> Router {
    Router::new()
        .route("/status", get(get_status))
        .route(
            "/containers",
            get(containers::list_containers).post(containers::create_container),
        )
        .route(
            "/containers/{id}",
            get(containers::inspect_container)
                .put(containers::recreate_container)
                .delete(containers::remove_container),
        )
        .route("/containers/{id}/stats", get(containers::container_stats))
        .route(
            "/containers/{id}/{action}",
            post(containers::container_action),
        )
        .route("/containers/{id}/logs", get(containers::ws_container_logs))
        .route("/containers/{id}/exec", get(containers::ws_container_exec))
        .route("/images", get(images::list_images))
        .route("/images/inspect", get(images::inspect_image))
        .route("/images/search", get(images::search_images))
        .route("/images/pull", get(images::ws_pull_image))
        .route("/images/{id}", delete(images::remove_image))
        .route(
            "/networks",
            get(networks::list_networks).post(networks::create_network),
        )
        .route("/networks/{id}", delete(networks::remove_network))
        .route(
            "/volumes",
            get(volumes::list_volumes).post(volumes::create_volume),
        )
        .route("/volumes/{name}", delete(volumes::remove_volume))
        .route("/compose", get(compose::list_compose))
        .route(
            "/compose/files",
            get(compose::list_compose_files).post(compose::save_compose_file),
        )
        .route(
            "/compose/files/{project}",
            delete(compose::delete_compose_file),
        )
        .route(
            "/compose/{project}/deploy",
            post(compose::deploy_compose_project),
        )
        .route(
            "/compose/{project}/deploy/stream",
            get(compose::ws_deploy_compose),
        )
        .route(
            "/compose/{project}/down",
            post(compose::down_compose_project),
        )
        .route(
            "/compose/{project}/down/stream",
            get(compose::ws_down_compose),
        )
        .route("/compose/{project}/{action}", post(compose::compose_action))
        .route(
            "/settings",
            get(settings::get_settings).put(settings::save_settings),
        )
        .route("/daemon/{action}", post(settings::daemon_action))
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

pub(crate) fn api_error(
    status: StatusCode,
    code: &'static str,
    message: impl Into<String>,
) -> Response {
    (
        status,
        Json(ErrorEnvelope {
            code,
            message: message.into(),
        }),
    )
        .into_response()
}

pub(crate) fn docker_error_response(err: DockerError) -> Response {
    match err {
        DockerError::Unavailable(msg) => api_error(StatusCode::BAD_GATEWAY, "bad_gateway", msg),
        DockerError::NotFound(msg) => api_error(StatusCode::NOT_FOUND, "not_found", msg),
        DockerError::Conflict(msg) => api_error(StatusCode::CONFLICT, "conflict", msg),
        DockerError::BadRequest(msg) => api_error(StatusCode::BAD_REQUEST, "invalid_input", msg),
        DockerError::Timeout(msg) => api_error(StatusCode::GATEWAY_TIMEOUT, "gateway_timeout", msg),
        DockerError::Upstream(msg) => api_error(StatusCode::BAD_GATEWAY, "bad_gateway", msg),
    }
}

async fn get_status(State(state): State<Arc<DockerState>>) -> Response {
    let compose_available = ws::resolve_compose_command().is_some();
    let info = match state.client.get_json("/info").await {
        Ok(v) => v,
        Err(DockerError::Unavailable(msg)) => {
            return Json(json!({
                "running": false,
                "reason": msg,
                "compose_available": compose_available,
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

    let (containers_res, networks_res) = tokio::join!(
        state.client.get_json("/containers/json?all=1"),
        state.client.get_json("/networks")
    );
    let containers_raw = containers_res.unwrap_or(Value::Array(Vec::new()));
    let networks_raw = networks_res.unwrap_or(Value::Array(Vec::new()));
    let stacks = aggregate_compose_stacks(&containers_raw);

    Json(json!({
        "running": true,
        "compose_available": compose_available,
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

async fn prune_unused(State(state): State<Arc<DockerState>>) -> Response {
    let (c_res, i_res, v_res, n_res) = tokio::join!(
        state.client.post_json("/containers/prune", None),
        state.client.post_json("/images/prune", None),
        state.client.post_json("/volumes/prune", None),
        state.client.post_json("/networks/prune", None)
    );
    let mut reclaimed: u64 = 0;
    let mut warnings: Vec<String> = Vec::new();
    let mut ok_count = 0usize;

    for (label, res) in [
        ("containers", c_res),
        ("images", i_res),
        ("volumes", v_res),
        ("networks", n_res),
    ] {
        match res {
            Ok(v) => {
                ok_count += 1;
                reclaimed = reclaimed
                    .saturating_add(v.get("SpaceReclaimed").and_then(Value::as_u64).unwrap_or(0));
            }
            Err(err) => warnings.push(format!("{label}: {}", err.message())),
        }
    }

    if ok_count == 0 {
        return api_error(StatusCode::BAD_GATEWAY, "bad_gateway", warnings.join("; "));
    }

    Json(json!({
        "ok": warnings.is_empty(),
        "reclaimed_bytes": reclaimed,
        "warnings": warnings,
    }))
    .into_response()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::docker::{
        is_valid_docker_id, is_valid_log_max_file, is_valid_log_max_size, is_valid_mirror_url,
        is_valid_project_name, mask_sensitive_env, normalize_pull_image_ref, normalize_search_term,
        parse_container_stats, parse_device_mapping, parse_image_search, DeviceMapping,
    };
    use axum::http::Method;
    use bytes::Bytes;
    use http_body_util::{BodyExt, Full};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use tokio::net::UnixListener;

    async fn spawn_mock_docker(
        start_fail: bool,
    ) -> (PathBuf, Arc<AtomicUsize>, tokio::task::JoinHandle<()>) {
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
        let deleted_count = Arc::new(AtomicUsize::new(0));
        let deleted_clone = deleted_count.clone();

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
                            "NetworkSettings": {
                                "Networks": {
                                    "bridge": {
                                        "NetworkID": "net1234567890abc",
                                        "IPAddress": "172.17.0.2"
                                    }
                                }
                            },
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
                            "Tty": false,
                            "Cmd": ["nginx", "-g", "daemon off;"],
                            "Env": [
                                "TZ=Asia/Shanghai",
                                "DB_PASSWORD=supersecret",
                                "DATABASE_URL=postgres://user:pw@db:5432/app"
                            ]
                        },
                        "State": { "Status": "running" },
                        "HostConfig": {
                            "RestartPolicy": { "Name": "unless-stopped" },
                            "NetworkMode": "bridge",
                            "Privileged": false,
                            "Memory": 268435456,
                            "NanoCpus": 1500000000,
                            "Devices": [
                                { "PathOnHost": "/dev/net/tun", "PathInContainer": "/dev/net/tun", "CgroupPermissions": "rwm" },
                                { "PathOnHost": "/dev/sda", "PathInContainer": "/dev/disk0", "CgroupPermissions": "r" }
                            ],
                            "PortBindings": {
                                "80/tcp": [{ "HostPort": "8080" }]
                            }
                        },
                        "Mounts": [{ "Source": "/opt/web", "Destination": "/usr/share/nginx/html", "RW": false }],
                        "NetworkSettings": {
                            "Ports": {
                                "80/tcp": [{ "HostPort": "8080" }],
                                "443/tcp": null
                            },
                            "Networks": { "bridge": { "IPAddress": "172.17.0.2" } }
                        }
                    }))
                }),
            )
            .route(
                "/containers/create",
                post(|Json(body): Json<Value>| async move {
                    // 回传收到的 Env 供测试校验脱敏环境变量自动回填
                    let env = body.get("Env").cloned().unwrap_or(json!([]));
                    Json(json!({ "Id": "new1234567890", "EchoEnv": env }))
                }),
            )
            .route(
                "/containers/{id}/stop",
                post(|| async { StatusCode::NO_CONTENT }),
            )
            .route(
                "/containers/{id}/rename",
                post(|| async { StatusCode::NO_CONTENT }),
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
                "/volumes/prune",
                post(|| async { Json(json!({ "SpaceReclaimed": 512 })) }),
            )
            .route("/networks/prune", post(|| async { Json(json!({})) }))
            .route(
                "/containers/{id}/start",
                post(move || async move {
                    if start_fail {
                        (
                            StatusCode::BAD_REQUEST,
                            Json(json!({ "message": "port already allocated" })),
                        )
                            .into_response()
                    } else {
                        StatusCode::NO_CONTENT.into_response()
                    }
                }),
            )
            .route(
                "/containers/{id}",
                delete(move || {
                    let c = deleted_clone.clone();
                    async move {
                        c.fetch_add(1, Ordering::SeqCst);
                        StatusCode::NO_CONTENT
                    }
                }),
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
            .route(
                "/images/{name}/json",
                get(|| async {
                    Json(json!({
                        "Config": {
                            "ExposedPorts": { "443/tcp": {}, "80/tcp": {} },
                            "Volumes": { "/var/log/nginx": {}, "/etc/nginx": {} }
                        }
                    }))
                }),
            )
            .route(
                "/images/search",
                get(|| async {
                    Json(json!([
                        {
                            "name": "nginx",
                            "description": "Official build of Nginx.",
                            "star_count": 20000,
                            "is_official": true,
                            "is_automated": false
                        }
                    ]))
                }),
            )
            .route("/images/{id}", delete(|| async { StatusCode::OK }))
            .route(
                "/networks",
                get(|| async {
                    // 模拟 Docker 29+ 省略 Containers 字段的真实返回结构
                    Json(json!([
                        {
                            "Id": "net1234567890abc",
                            "Name": "bridge",
                            "Driver": "bridge",
                            "Scope": "local",
                            "Internal": false
                        }
                    ]))
                }),
            )
            .route(
                "/networks/{id}",
                get(|| async { Json(json!({ "Id": "net1234567890abc", "Name": "bridge" })) })
                    .delete(|| async { StatusCode::NO_CONTENT }),
            );

        let handle = tokio::spawn(async move {
            let _ = axum::serve(listener, mock_app).await;
        });
        (sock, deleted_count, handle)
    }

    async fn send_req_with_body(
        app: &Router,
        method: Method,
        uri: &str,
        with_ctx: bool,
        body: Option<Value>,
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
        let body_bytes = if let Some(val) = body {
            req = req.header("Content-Type", "application/json");
            Bytes::from(serde_json::to_vec(&val).unwrap())
        } else {
            Bytes::new()
        };
        let resp = sender
            .send_request(req.body(Full::new(body_bytes)).unwrap())
            .await
            .unwrap();
        let status = resp.status();
        let bytes = resp.into_body().collect().await.unwrap().to_bytes();
        srv.abort();
        let _ = std::fs::remove_dir_all(&dir);
        let json = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        (status, json)
    }

    #[test]
    fn validates_names_urls_env_masking_and_stats() {
        assert!(!is_valid_project_name("."));
        assert!(!is_valid_project_name(".."));
        assert!(!is_valid_project_name("-bad"));
        assert!(!is_valid_project_name("BadUpper"));
        assert!(!is_valid_project_name("a.b"));
        assert!(is_valid_project_name("media_stack-1"));

        assert!(!is_valid_docker_id("."));
        assert!(!is_valid_docker_id("-flag"));
        assert!(is_valid_docker_id("abcdef123456"));

        assert!(is_valid_mirror_url("https://mirror.example.com"));
        assert!(!is_valid_mirror_url("https://"));
        assert!(!is_valid_mirror_url("https://a.com\n"));

        assert!(is_valid_log_max_size("10m"));
        assert!(is_valid_log_max_size("512K"));
        assert!(is_valid_log_max_size("1g"));
        assert!(!is_valid_log_max_size("0m"));
        assert!(!is_valid_log_max_size("10mb"));
        assert!(!is_valid_log_max_size("-5m"));

        assert!(is_valid_log_max_file("3"));
        assert!(is_valid_log_max_file("100"));
        assert!(!is_valid_log_max_file("0"));
        assert!(!is_valid_log_max_file("101"));
        assert!(!is_valid_log_max_file("abc"));

        assert_eq!(
            parse_device_mapping("/dev/net/tun"),
            Some(DeviceMapping {
                host: "/dev/net/tun".into(),
                container: "/dev/net/tun".into(),
                permissions: "rwm".into(),
            })
        );
        assert_eq!(
            parse_device_mapping("/dev/sda:/dev/disk0:r"),
            Some(DeviceMapping {
                host: "/dev/sda".into(),
                container: "/dev/disk0".into(),
                permissions: "r".into(),
            })
        );
        assert_eq!(parse_device_mapping("/etc/passwd"), None);
        assert_eq!(parse_device_mapping("/dev/../etc/shadow"), None);
        assert_eq!(parse_device_mapping("/dev/sda:/dev/sda:xyz"), None);

        assert_eq!(mask_sensitive_env("JWT_BEARER=abc"), "JWT_BEARER=***");
        assert_eq!(
            mask_sensitive_env("DATABASE_URL=postgres://u:p@host/db"),
            "DATABASE_URL=***"
        );
        assert_eq!(mask_sensitive_env("TZ=Asia/Shanghai"), "TZ=Asia/Shanghai");

        let stats = parse_container_stats(&json!({
            "cpu_stats": { "cpu_usage": { "total_usage": 200 }, "system_cpu_usage": 1000, "online_cpus": 2 },
            "precpu_stats": { "cpu_usage": { "total_usage": 100 }, "system_cpu_usage": 500 },
            "memory_stats": { "usage": 1000, "limit": 2000, "stats": { "cache": 200 } },
            "networks": { "eth0": { "rx_bytes": 123, "tx_bytes": 456 } },
            "pids_stats": { "current": 9 }
        }));
        assert_eq!(stats.cpu_percent, 40.0);
        assert_eq!(stats.mem_usage_bytes, 800);
        assert_eq!(stats.mem_percent, 40.0);
        assert_eq!(stats.rx_bytes, 123);
        assert_eq!(stats.tx_bytes, 456);
        assert_eq!(stats.pids, 9);

        assert_eq!(normalize_search_term(" nginx:alpine "), "nginx");
        assert_eq!(normalize_search_term("bitnami/redis:7.2"), "bitnami/redis");
        assert_eq!(normalize_search_term("nginx@sha256:deadbeef"), "nginx");

        assert_eq!(normalize_pull_image_ref("nginx"), "nginx:latest");
        assert_eq!(
            normalize_pull_image_ref("xhofe/alist"),
            "xhofe/alist:latest"
        );
        assert_eq!(
            normalize_pull_image_ref("localhost:5000/app"),
            "localhost:5000/app:latest"
        );
        assert_eq!(
            normalize_pull_image_ref("localhost:5000/app:v1"),
            "localhost:5000/app:v1"
        );
        assert_eq!(normalize_pull_image_ref("nginx:alpine"), "nginx:alpine");
        assert_eq!(
            normalize_pull_image_ref("nginx@sha256:deadbeef"),
            "nginx@sha256:deadbeef"
        );

        let v2_items = parse_image_search(&json!({
            "results": [
                {
                    "repo_name": "nginx",
                    "short_description": "Official build of Nginx.",
                    "star_count": 21450,
                    "is_official": true,
                    "is_automated": false
                }
            ]
        }));
        assert_eq!(v2_items.len(), 1);
        assert_eq!(v2_items[0].name, "nginx");
        assert_eq!(v2_items[0].description, "Official build of Nginx.");
        assert!(v2_items[0].is_official);

        let timeout_resp = docker_error_response(DockerError::Timeout("timed out".into()));
        assert_eq!(timeout_resp.status(), StatusCode::GATEWAY_TIMEOUT);
    }

    #[tokio::test]
    async fn rejects_missing_sight_context_headers() {
        let (sock, _, handle) = spawn_mock_docker(false).await;
        let app = build_router(Arc::new(DockerState::new(sock.clone())));

        let (status, body) = send_req_with_body(&app, Method::GET, "/status", false, None).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        assert_eq!(body["code"], "forbidden");

        handle.abort();
        let _ = std::fs::remove_dir_all(sock.parent().unwrap());
    }

    #[tokio::test]
    async fn lists_and_controls_docker_resources_safely() {
        let (sock, _, handle) = spawn_mock_docker(false).await;
        let tmp = sock.parent().unwrap().to_path_buf();
        let daemon_json = tmp.join("daemon.json");
        let compose_dir = tmp.join("compose");
        let fake_init = tmp.join("init-dockerd");
        std::fs::write(&fake_init, "#!/bin/sh\nexit 0\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&fake_init, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let app = build_router(Arc::new(DockerState::with_all_paths(
            sock.clone(),
            daemon_json.clone(),
            compose_dir.clone(),
            fake_init.clone(),
        )));

        let (status, st) = send_req_with_body(&app, Method::GET, "/status", true, None).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(st["running"], true);
        assert_eq!(st["compose_total"], 1);

        let (status, detail) = send_req_with_body(
            &app,
            Method::GET,
            "/containers/abcdef1234567890",
            true,
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(detail["restart_policy"], "unless-stopped");
        assert_eq!(detail["network_mode"], "bridge");
        assert_eq!(detail["network_names"][0], "bridge");
        assert_eq!(detail["ports"][0], "8080->80/tcp");
        assert_eq!(detail["ports"][1], "443/tcp");
        assert_eq!(detail["port_specs"][0], "8080:80/tcp");
        assert_eq!(detail["memory_mb"], 256);
        assert_eq!(detail["cpus"], 1.5);
        assert_eq!(detail["devices"][0], "/dev/net/tun");
        assert_eq!(detail["devices"][1], "/dev/sda:/dev/disk0:r");
        assert_eq!(
            detail["mount_specs"][0],
            "/opt/web:/usr/share/nginx/html:ro"
        );
        assert_eq!(detail["env"][1], "DB_PASSWORD=***");
        assert_eq!(detail["env"][2], "DATABASE_URL=***");

        // 拒绝端口 0、越界资源限额与非法设备路径
        let (status, _) = send_req_with_body(
            &app,
            Method::POST,
            "/containers",
            true,
            Some(json!({ "image": "nginx:alpine", "ports": ["0:80"] })),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        let (status, _) = send_req_with_body(
            &app,
            Method::POST,
            "/containers",
            true,
            Some(json!({ "image": "nginx:alpine", "memory_mb": 2 })),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        let (status, _) = send_req_with_body(
            &app,
            Method::POST,
            "/containers",
            true,
            Some(json!({ "image": "nginx:alpine", "cpus": 0.0 })),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        let (status, _) = send_req_with_body(
            &app,
            Method::POST,
            "/containers",
            true,
            Some(json!({ "image": "nginx:alpine", "devices": ["/etc/passwd"] })),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        let (status, created) = send_req_with_body(
            &app,
            Method::POST,
            "/containers",
            true,
            Some(json!({
                "image": "nginx:alpine",
                "memory_mb": 256,
                "cpus": 0.5,
                "devices": ["/dev/net/tun"]
            })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(created["ok"], true);

        // 编辑并重建容器：保留原名并安全替换
        let (status, recreated) = send_req_with_body(
            &app,
            Method::PUT,
            "/containers/abcdef1234567890",
            true,
            Some(json!({
                "image": "nginx:alpine",
                "name": "web-app",
                "network_mode": "bridge",
                "ports": ["8081:80/tcp"],
                "env": ["TZ=Asia/Shanghai", "DB_PASSWORD=***"]
            })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(recreated["id"], "new1234567890");
        assert_eq!(recreated["replaced_id"], "abcdef1234567890");

        // Docker 29+ /networks 省略 Containers 时，仍从容器列表统计准确接入数
        let (status, nets) = send_req_with_body(&app, Method::GET, "/networks", true, None).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(nets["networks"][0]["name"], "bridge");
        assert_eq!(nets["networks"][0]["containers_count"], 1);

        // 拒绝删除内置网络（即使传入 hex ID）
        let (status, _) = send_req_with_body(
            &app,
            Method::DELETE,
            "/networks/net1234567890abc",
            true,
            None,
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);

        // Compose 保存/删除与拒绝 "." 路径清空目录
        let (status, _) = send_req_with_body(
            &app,
            Method::POST,
            "/compose/files",
            true,
            Some(json!({ "project": "demo_app", "content": "services:\n  web:\n    image: nginx\n" })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let (status, _) =
            send_req_with_body(&app, Method::DELETE, "/compose/files/%2e", true, None).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert!(compose_dir.join("demo_app/compose.yaml").is_file());

        // daemon.json 拒绝覆写损坏文件，合法文件保留既有字段
        std::fs::write(&daemon_json, "{not valid json").unwrap();
        let (status, _) = send_req_with_body(
            &app,
            Method::PUT,
            "/settings",
            true,
            Some(json!({ "registry_mirrors": ["https://mirror.example.com"], "data_root": "/opt/docker" })),
        )
        .await;
        assert_eq!(status, StatusCode::CONFLICT);

        std::fs::write(&daemon_json, r#"{"storage-driver":"overlay2"}"#).unwrap();
        let (status, _) = send_req_with_body(
            &app,
            Method::PUT,
            "/settings",
            true,
            Some(json!({
                "registry_mirrors": ["https://mirror.example.com"],
                "data_root": "/opt/docker",
                "log_max_size": "10M",
                "log_max_file": "3"
            })),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let saved: Value =
            serde_json::from_str(&std::fs::read_to_string(&daemon_json).unwrap()).unwrap();
        assert_eq!(saved["storage-driver"], "overlay2");
        assert_eq!(saved["data-root"], "/opt/docker");
        assert_eq!(saved["log-driver"], "json-file");
        assert_eq!(saved["log-opts"]["max-size"], "10m");
        assert_eq!(saved["log-opts"]["max-file"], "3");

        let (status, loaded_settings) =
            send_req_with_body(&app, Method::GET, "/settings", true, None).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(loaded_settings["log_max_size"], "10m");
        assert_eq!(loaded_settings["log_max_file"], "3");

        let (status, _) = send_req_with_body(
            &app,
            Method::PUT,
            "/settings",
            true,
            Some(json!({ "log_max_size": "bad", "log_max_file": "3" })),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);

        // 引擎启停/重启端点
        let (status, _) =
            send_req_with_body(&app, Method::POST, "/daemon/invalid", true, None).await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        let (status, restart_res) =
            send_req_with_body(&app, Method::POST, "/daemon/restart", true, None).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(restart_res["ok"], true);
        assert_eq!(restart_res["running"], true);

        let (status, pruned) = send_req_with_body(&app, Method::POST, "/prune", true, None).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(pruned["reclaimed_bytes"], 3584);

        // 带 :tag 的镜像搜索词自动剥离标签后成功检索
        let (status, search) = send_req_with_body(
            &app,
            Method::GET,
            "/images/search?term=nginx%3Aalpine&limit=10",
            true,
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(search["results"][0]["name"], "nginx");

        // 镜像元信息提取默认暴露端口（按端口号升序）与挂载卷
        let (status, meta) = send_req_with_body(
            &app,
            Method::GET,
            "/images/inspect?image=nginx%3Aalpine",
            true,
            None,
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(meta["exposed_ports"], json!(["80/tcp", "443/tcp"]));
        assert_eq!(meta["volumes"], json!(["/etc/nginx", "/var/log/nginx"]));

        handle.abort();
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn rolls_back_container_when_start_fails() {
        let (sock, deleted_count, handle) = spawn_mock_docker(true).await;
        let app = build_router(Arc::new(DockerState::new(sock.clone())));

        let (status, _) = send_req_with_body(
            &app,
            Method::POST,
            "/containers",
            true,
            Some(json!({ "image": "nginx:alpine", "name": "web1" })),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(deleted_count.load(Ordering::SeqCst), 1);

        // 编辑重建启动失败时应删除新建的失败容器并回滚保留旧容器
        let (status, _) = send_req_with_body(
            &app,
            Method::PUT,
            "/containers/abcdef1234567890",
            true,
            Some(json!({ "image": "nginx:alpine", "name": "web-app", "ports": ["80:80"] })),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST);
        assert_eq!(deleted_count.load(Ordering::SeqCst), 2);

        handle.abort();
        let _ = std::fs::remove_dir_all(sock.parent().unwrap());
    }
}
