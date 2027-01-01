use super::{api_error, DockerState};
use crate::docker::is_valid_mirror_url;
use crate::store;
use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};
use std::sync::Arc;

#[derive(Deserialize)]
pub struct SaveSettingsReq {
    #[serde(default)]
    pub registry_mirrors: Vec<String>,
    #[serde(default)]
    pub data_root: String,
}

pub async fn get_settings(State(state): State<Arc<DockerState>>) -> Response {
    let raw = match store::read_optional_string(state.daemon_json_path.clone()).await {
        Ok(Some(s)) => s,
        Ok(None) => "{}".into(),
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
    Json(json!({
        "registry_mirrors": mirrors,
        "data_root": data_root,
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

    let _guard = state.settings_lock.lock().await;

    // 仅当文件不存在时初始化为空对象；若读取失败或原文件损坏则拒绝覆写，防止清空既有配置
    let existing = match store::read_optional_string(state.daemon_json_path.clone()).await {
        Ok(Some(s)) => s,
        Ok(None) => "{}".into(),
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

    Json(json!({ "ok": true, "registry_mirrors": mirrors, "data_root": data_root })).into_response()
}
