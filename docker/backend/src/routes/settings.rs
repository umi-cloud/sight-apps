use super::{api_error, DockerState};
use crate::docker::{is_valid_log_max_file, is_valid_log_max_size, is_valid_mirror_url};
use crate::store;
use axum::extract::{Path as AxumPath, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tokio::process::Command;

const DEFAULT_DAEMON_JSON: &str = "/etc/docker/daemon.json";
const OPENWRT_RUNTIME_DAEMON_JSON: &str = "/tmp/dockerd/daemon.json";
const OPENWRT_DOCKERD_UCI: &str = "/etc/config/dockerd";
const DAEMON_SYNC_WAIT: Duration = Duration::from_secs(6);
const DAEMON_CMD_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Deserialize)]
pub struct SaveSettingsReq {
    #[serde(default)]
    pub registry_mirrors: Vec<String>,
    #[serde(default)]
    pub data_root: String,
    #[serde(default)]
    pub log_max_size: String,
    #[serde(default)]
    pub log_max_file: String,
}

/// 读取 daemon.json；在 OpenWrt 尚未创建 `/etc/docker/daemon.json` 时，
/// 回退读取 `/etc/init.d/dockerd` 生成的 `/tmp/dockerd/daemon.json`，保留既有 data-root 与防火墙选项。
async fn read_effective_daemon_json(path: &Path) -> Result<String, String> {
    match store::read_optional_string(path.to_path_buf())
        .await
        .map_err(|e| e.to_string())?
    {
        Some(s) => Ok(s),
        None => {
            if path == Path::new(DEFAULT_DAEMON_JSON) {
                if let Ok(Some(s)) =
                    store::read_optional_string(PathBuf::from(OPENWRT_RUNTIME_DAEMON_JSON)).await
                {
                    return Ok(s);
                }
            }
            Ok("{}".into())
        }
    }
}

/// OpenWrt `/etc/init.d/dockerd` 默认由 `/etc/config/dockerd` 生成 `/tmp/dockerd/daemon.json`，
/// 仅在设置了 `dockerd.globals.alt_config_file` 后才加载 `/etc/docker/daemon.json`。
async fn sync_openwrt_alt_config_file(path: &Path) -> Result<(), String> {
    if path != Path::new(DEFAULT_DAEMON_JSON) {
        return Ok(());
    }
    let has_uci_cfg = tokio::task::spawn_blocking(|| Path::new(OPENWRT_DOCKERD_UCI).is_file())
        .await
        .unwrap_or(false);
    if !has_uci_cfg {
        return Ok(());
    }
    let set_status = Command::new("uci")
        .args([
            "set",
            &format!("dockerd.globals.alt_config_file={DEFAULT_DAEMON_JSON}"),
        ])
        .status()
        .await
        .map_err(|e| format!("Failed to execute uci set: {e}"))?;
    if !set_status.success() {
        return Err("uci set dockerd.globals.alt_config_file failed".into());
    }
    let commit_status = Command::new("uci")
        .args(["commit", "dockerd"])
        .status()
        .await
        .map_err(|e| format!("Failed to execute uci commit: {e}"))?;
    if !commit_status.success() {
        return Err("uci commit dockerd failed".into());
    }
    Ok(())
}

pub async fn get_settings(State(state): State<Arc<DockerState>>) -> Response {
    let raw = match read_effective_daemon_json(&state.daemon_json_path).await {
        Ok(s) => s,
        Err(e) => {
            return api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "internal_error",
                format!("Failed to read daemon.json: {e}"),
            );
        }
    };
    let parsed: Value = match serde_json::from_str::<Value>(&raw) {
        Ok(v) if v.is_object() => v,
        Ok(_) => {
            return api_error(
                StatusCode::CONFLICT,
                "conflict",
                "Existing daemon.json root must be a JSON object",
            );
        }
        Err(e) => {
            return api_error(
                StatusCode::CONFLICT,
                "conflict",
                format!("Existing daemon.json is not valid JSON: {e}"),
            );
        }
    };
    let mirrors: Vec<String> = parsed
        .get("registry-mirrors")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(String::from)
                .collect()
        })
        .unwrap_or_default();
    let data_root = parsed
        .get("data-root")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let log_opts = parsed.get("log-opts").and_then(Value::as_object);
    let log_max_size = log_opts
        .and_then(|o| o.get("max-size"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let log_max_file = log_opts
        .and_then(|o| o.get("max-file"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    Json(json!({
        "registry_mirrors": mirrors,
        "data_root": data_root,
        "log_max_size": log_max_size,
        "log_max_file": log_max_file,
    }))
    .into_response()
}

pub async fn save_settings(
    State(state): State<Arc<DockerState>>,
    Json(req): Json<SaveSettingsReq>,
) -> Response {
    let mut mirrors = Vec::new();
    for raw in req.registry_mirrors {
        let url = raw.trim();
        if url.is_empty() {
            continue;
        }
        if !is_valid_mirror_url(url) {
            return api_error(
                StatusCode::BAD_REQUEST,
                "invalid_input",
                "Registry mirror URL must be a valid http:// or https:// URL without spaces or control chars",
            );
        }
        mirrors.push(url.to_string());
    }
    let data_root = req.data_root.trim();
    if !data_root.is_empty()
        && (!data_root.starts_with('/')
            || data_root.contains("..")
            || data_root.bytes().any(|b| b.is_ascii_control()))
    {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "data_root must be an absolute path without '..'",
        );
    }
    let log_max_size = req.log_max_size.trim().to_ascii_lowercase();
    if !log_max_size.is_empty() && !is_valid_log_max_size(&log_max_size) {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "log_max_size must be a positive size with unit k/m/g (e.g. 10m)",
        );
    }
    let log_max_file = req.log_max_file.trim().to_string();
    if !log_max_file.is_empty() && !is_valid_log_max_file(&log_max_file) {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "log_max_file must be an integer between 1 and 100",
        );
    }

    let _guard = state.settings_lock.lock().await;

    // 仅当文件不存在时回退读取 OpenWrt 运行态配置或初始化为空对象；若原文件损坏则拒绝覆写
    let existing = match read_effective_daemon_json(&state.daemon_json_path).await {
        Ok(s) => s,
        Err(e) => {
            return api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "internal_error",
                format!("Failed to read existing daemon.json: {e}"),
            );
        }
    };
    let mut doc: serde_json::Map<String, Value> = match serde_json::from_str::<Value>(&existing) {
        Ok(Value::Object(map)) => map,
        Ok(_) => {
            return api_error(
                StatusCode::CONFLICT,
                "conflict",
                "Refusing to overwrite daemon.json because root is not a JSON object",
            );
        }
        Err(e) => {
            return api_error(
                StatusCode::CONFLICT,
                "conflict",
                format!("Refusing to overwrite invalid daemon.json: {e}"),
            );
        }
    };

    if mirrors.is_empty() {
        doc.remove("registry-mirrors");
    } else {
        doc.insert("registry-mirrors".into(), json!(mirrors));
    }
    if data_root.is_empty() {
        doc.remove("data-root");
    } else {
        doc.insert("data-root".into(), json!(data_root));
    }

    let mut log_opts = doc
        .get("log-opts")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    if log_max_size.is_empty() {
        log_opts.remove("max-size");
    } else {
        log_opts.insert("max-size".into(), json!(log_max_size));
    }
    if log_max_file.is_empty() {
        log_opts.remove("max-file");
    } else {
        log_opts.insert("max-file".into(), json!(log_max_file));
    }
    if log_opts.is_empty() {
        doc.remove("log-opts");
    } else {
        if !doc.contains_key("log-driver") {
            doc.insert("log-driver".into(), json!("json-file"));
        }
        doc.insert("log-opts".into(), Value::Object(log_opts));
    }

    let serialized = match serde_json::to_string_pretty(&Value::Object(doc)) {
        Ok(s) => format!("{s}\n"),
        Err(e) => {
            return api_error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "internal_error",
                e.to_string(),
            );
        }
    };
    if let Err(e) =
        store::write_atomic(state.daemon_json_path.clone(), serialized.into_bytes()).await
    {
        return api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal_error",
            format!("Failed to write daemon.json: {e}"),
        );
    }
    if let Err(e) = sync_openwrt_alt_config_file(&state.daemon_json_path).await {
        return api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal_error",
            format!("daemon.json saved, but failed to update OpenWrt UCI alt_config_file: {e}"),
        );
    }

    Json(json!({
        "ok": true,
        "registry_mirrors": mirrors,
        "data_root": data_root,
        "log_max_size": log_max_size,
        "log_max_file": log_max_file,
    }))
    .into_response()
}

/// 启动或重启本地 `dockerd` 服务；短时间内完成直接返回 200，若仍在优雅停止容器则返回 202 由前端轮询状态，
/// 避免触发宿主 UDS 10 秒反代超时，同时用互斥锁防止重复并发重启。
pub async fn daemon_action(
    State(state): State<Arc<DockerState>>,
    AxumPath(action): AxumPath<String>,
) -> Response {
    if action != "start" && action != "restart" {
        return api_error(
            StatusCode::BAD_REQUEST,
            "invalid_input",
            "Unsupported daemon action (allowed: start, restart)",
        );
    }

    let script = state.daemon_init_script.clone();
    let script_ok = tokio::task::spawn_blocking({
        let p = script.clone();
        move || p.is_file()
    })
    .await
    .unwrap_or(false);
    if !script_ok {
        return api_error(
            StatusCode::BAD_REQUEST,
            "unsupported_capability",
            format!("Docker init script not found: {}", script.display()),
        );
    }

    let Ok(guard) = state.daemon_lock.clone().try_lock_owned() else {
        return api_error(
            StatusCode::CONFLICT,
            "conflict",
            "Docker daemon operation is already in progress",
        );
    };

    let (tx, rx) = tokio::sync::oneshot::channel::<Result<(), String>>();
    let action_cmd = action.clone();
    tokio::spawn(async move {
        let _hold = guard;
        let child = match Command::new(&script)
            .arg(&action_cmd)
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .kill_on_drop(true)
            .spawn()
        {
            Ok(c) => c,
            Err(e) => {
                let _ = tx.send(Err(format!("Failed to run {}: {e}", script.display())));
                return;
            }
        };
        let res = match tokio::time::timeout(DAEMON_CMD_TIMEOUT, child.wait_with_output()).await {
            Ok(Ok(out)) if out.status.success() => Ok(()),
            Ok(Ok(out)) => {
                let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
                let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
                let detail = if !stderr.is_empty() {
                    stderr
                } else if !stdout.is_empty() {
                    stdout
                } else {
                    format!("exit status {}", out.status)
                };
                Err(format!("dockerd {action_cmd} failed: {detail}"))
            }
            Ok(Err(e)) => Err(format!("dockerd {action_cmd} failed: {e}")),
            Err(_) => Err(format!("dockerd {action_cmd} timed out")),
        };
        let _ = tx.send(res);
    });

    match tokio::time::timeout(DAEMON_SYNC_WAIT, rx).await {
        Ok(Ok(Ok(()))) => {
            let mut running = false;
            for _ in 0..4 {
                if state.client.get_json("/info").await.is_ok() {
                    running = true;
                    break;
                }
                tokio::time::sleep(Duration::from_millis(350)).await;
            }
            Json(json!({
                "ok": true,
                "pending": !running,
                "running": running,
                "action": action,
            }))
            .into_response()
        }
        Ok(Ok(Err(msg))) => api_error(StatusCode::BAD_GATEWAY, "bad_gateway", msg),
        Ok(Err(_)) => api_error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal_error",
            "Daemon task terminated unexpectedly",
        ),
        Err(_) => (
            StatusCode::ACCEPTED,
            Json(json!({
                "ok": true,
                "pending": true,
                "running": false,
                "action": action,
            })),
        )
            .into_response(),
    }
}
