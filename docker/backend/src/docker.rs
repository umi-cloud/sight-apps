use bytes::Bytes;
use http_body_util::{BodyExt, Full};
use hyper::body::Incoming;
use hyper::client::conn::http1::SendRequest;
use hyper::{Method, Request, Response, StatusCode};
use hyper_util::rt::TokioIo;
use serde::Serialize;
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio::net::UnixStream;

pub const DOCKER_CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
pub const DOCKER_REQUEST_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_BODY_BYTES: usize = 4 * 1024 * 1024;

#[derive(Debug)]
pub enum DockerError {
    Unavailable(String),
    NotFound(String),
    Conflict(String),
    BadRequest(String),
    Timeout(String),
    Upstream(String),
}

impl DockerError {
    pub fn message(&self) -> &str {
        match self {
            Self::Unavailable(m)
            | Self::NotFound(m)
            | Self::Conflict(m)
            | Self::BadRequest(m)
            | Self::Timeout(m)
            | Self::Upstream(m) => m,
        }
    }
}

#[derive(Debug, Clone)]
pub struct DockerClient {
    socket_path: PathBuf,
}

impl DockerClient {
    pub fn new(socket_path: PathBuf) -> Self {
        Self { socket_path }
    }

    pub fn socket_path(&self) -> &Path {
        &self.socket_path
    }

    /// 建立带超时的 Docker UDS + HTTP/1.1 连接，供 REST 与 WebSocket 流端点共用。
    pub async fn connect_http1(&self) -> Result<SendRequest<Full<Bytes>>, DockerError> {
        let stream = tokio::time::timeout(
            DOCKER_CONNECT_TIMEOUT,
            UnixStream::connect(&self.socket_path),
        )
        .await
        .map_err(|_| DockerError::Unavailable("Docker socket connect timed out".into()))?
        .map_err(|e| DockerError::Unavailable(format!("Docker daemon unreachable: {e}")))?;

        let io = TokioIo::new(stream);
        let (sender, conn) = tokio::time::timeout(
            DOCKER_CONNECT_TIMEOUT,
            hyper::client::conn::http1::handshake(io),
        )
        .await
        .map_err(|_| DockerError::Timeout("Docker HTTP handshake timed out".into()))?
        .map_err(|e| DockerError::Upstream(format!("Docker handshake failed: {e}")))?;

        tokio::spawn(async move {
            let _ = conn.await;
        });

        Ok(sender)
    }

    pub async fn request_raw(
        &self,
        method: Method,
        path_and_query: &str,
        body: Option<Bytes>,
    ) -> Result<(StatusCode, Bytes), DockerError> {
        let mut sender = self.connect_http1().await?;

        let mut builder = Request::builder()
            .method(method)
            .uri(path_and_query)
            .header("Host", "localhost");
        let full_body = if let Some(b) = body {
            builder = builder.header("Content-Type", "application/json");
            Full::new(b)
        } else {
            Full::new(Bytes::new())
        };

        let req = builder
            .body(full_body)
            .map_err(|e| DockerError::Upstream(format!("Request build failed: {e}")))?;

        let resp: Response<Incoming> =
            tokio::time::timeout(DOCKER_REQUEST_TIMEOUT, sender.send_request(req))
                .await
                .map_err(|_| DockerError::Timeout("Docker request timed out".into()))?
                .map_err(|e| DockerError::Upstream(format!("Docker request failed: {e}")))?;

        let status = resp.status();
        let collected = tokio::time::timeout(
            DOCKER_REQUEST_TIMEOUT,
            collect_limited(resp.into_body(), MAX_BODY_BYTES),
        )
        .await
        .map_err(|_| DockerError::Timeout("Docker response body timed out".into()))??;

        Ok((status, collected))
    }

    pub async fn get_json(&self, path_and_query: &str) -> Result<Value, DockerError> {
        let (status, bytes) = self.request_raw(Method::GET, path_and_query, None).await?;
        map_status_error(status, &bytes)?;
        serde_json::from_slice(&bytes)
            .map_err(|e| DockerError::Upstream(format!("Invalid Docker JSON: {e}")))
    }

    pub async fn post_json(
        &self,
        path_and_query: &str,
        payload: Option<&Value>,
    ) -> Result<Value, DockerError> {
        let body = payload
            .map(|v| serde_json::to_vec(v).map(Bytes::from))
            .transpose()
            .map_err(|e| DockerError::BadRequest(e.to_string()))?;
        let (status, bytes) = self.request_raw(Method::POST, path_and_query, body).await?;
        map_status_error(status, &bytes)?;
        if bytes.is_empty() {
            return Ok(Value::Null);
        }
        serde_json::from_slice(&bytes).or(Ok(Value::Null))
    }

    pub async fn delete_path(&self, path_and_query: &str) -> Result<(), DockerError> {
        let (status, bytes) = self
            .request_raw(Method::DELETE, path_and_query, None)
            .await?;
        map_status_error(status, &bytes)?;
        Ok(())
    }
}

pub async fn collect_limited(mut body: Incoming, max_bytes: usize) -> Result<Bytes, DockerError> {
    let mut out = Vec::new();
    while let Some(frame_res) = body.frame().await {
        let frame = frame_res.map_err(|e| DockerError::Upstream(e.to_string()))?;
        if let Some(chunk) = frame.data_ref() {
            if out.len().saturating_add(chunk.len()) > max_bytes {
                return Err(DockerError::Upstream(format!(
                    "Docker response exceeded {} bytes safety limit",
                    max_bytes
                )));
            }
            out.extend_from_slice(chunk);
        }
    }
    Ok(Bytes::from(out))
}

pub fn extract_docker_error_message(status: StatusCode, body: &[u8]) -> String {
    serde_json::from_slice::<Value>(body)
        .ok()
        .and_then(|v| v.get("message").and_then(Value::as_str).map(String::from))
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| format!("Docker API returned HTTP {}", status.as_u16()))
}

fn map_status_error(status: StatusCode, body: &[u8]) -> Result<(), DockerError> {
    if status.is_success() || status == StatusCode::NOT_MODIFIED {
        return Ok(());
    }
    let msg = extract_docker_error_message(status, body);
    match status {
        StatusCode::NOT_FOUND => Err(DockerError::NotFound(msg)),
        StatusCode::CONFLICT => Err(DockerError::Conflict(msg)),
        StatusCode::BAD_REQUEST => Err(DockerError::BadRequest(msg)),
        _ => Err(DockerError::Upstream(msg)),
    }
}

/// 严格校验容器/镜像/网络/卷 ID 或名称：拒绝 `.`、`..` 与 `-` 开头，防止路径与 CLI 选项注入。
pub fn is_valid_docker_id(id: &str) -> bool {
    if id.is_empty() || id.len() > 128 || id == "." || id == ".." || id.contains("..") {
        return false;
    }
    let bytes = id.as_bytes();
    if !bytes[0].is_ascii_alphanumeric() {
        return false;
    }
    bytes
        .iter()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b':' | b'-' | b'@'))
}

/// 严格校验 Docker Compose 项目名（与 Docker Compose 规范一致：小写字母数字开头，禁止 `.` 与 `-` 开头）。
pub fn is_valid_project_name(name: &str) -> bool {
    if name.is_empty() || name.len() > 64 {
        return false;
    }
    let bytes = name.as_bytes();
    if !(bytes[0].is_ascii_lowercase() || bytes[0].is_ascii_digit()) {
        return false;
    }
    bytes
        .iter()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'_' | b'-'))
}

/// 校验网络名与卷名（允许大小写与 `.`，但禁止 `.` / `..` 及非字母数字开头）。
pub fn is_valid_resource_name(name: &str) -> bool {
    if name.is_empty() || name.len() > 64 || name == "." || name == ".." || name.contains("..") {
        return false;
    }
    let bytes = name.as_bytes();
    if !bytes[0].is_ascii_alphanumeric() {
        return false;
    }
    bytes
        .iter()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
}

pub fn is_valid_image_ref(image: &str) -> bool {
    if image.is_empty() || image.len() > 255 || image.contains("..") {
        return false;
    }
    let bytes = image.as_bytes();
    if !bytes[0].is_ascii_alphanumeric() {
        return false;
    }
    bytes
        .iter()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'/' | b':' | b'.' | b'_' | b'-' | b'@'))
}

pub fn is_valid_search_term(term: &str) -> bool {
    let trimmed = term.trim();
    !trimmed.is_empty()
        && trimmed.len() <= 128
        && trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'/' | b'.' | b'_' | b'-' | b' '))
}

/// 规范化镜像搜索关键词：若用户输入完整镜像标签或摘要（如 `nginx:alpine`），自动剥离 `:tag` / `@digest` 后检索仓库。
pub fn normalize_search_term(raw: &str) -> String {
    let trimmed = raw.trim();
    let without_digest = trimmed.split_once('@').map_or(trimmed, |(left, _)| left);
    let last_slash = without_digest.rfind('/');
    let repo = match without_digest.rfind(':') {
        Some(colon) => match last_slash {
            Some(slash) if colon > slash => &without_digest[..colon],
            None => &without_digest[..colon],
            _ => without_digest,
        },
        None => without_digest,
    };
    repo.trim().to_string()
}

/// 规范化拉取镜像引用：Docker Engine `/images/create` 未指定 tag 或 digest 时会拉取全部标签，缺省统一补齐 `:latest`。
pub fn normalize_pull_image_ref(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.contains('@') {
        return trimmed.to_string();
    }
    let last_slash = trimmed.rfind('/');
    let has_tag = match trimmed.rfind(':') {
        Some(colon) => match last_slash {
            Some(slash) => colon > slash,
            None => true,
        },
        None => false,
    };
    if has_tag {
        trimmed.to_string()
    } else {
        format!("{trimmed}:latest")
    }
}

pub fn percent_encode_query(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for b in input.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

pub fn is_valid_mirror_url(url: &str) -> bool {
    if url.len() > 512 {
        return false;
    }
    let Some(rest) = url
        .strip_prefix("https://")
        .or_else(|| url.strip_prefix("http://"))
    else {
        return false;
    };
    let host = rest.split('/').next().unwrap_or("");
    if host.is_empty() {
        return false;
    }
    !url.bytes()
        .any(|b| b.is_ascii_control() || b.is_ascii_whitespace() || matches!(b, b'"' | b'\\'))
}

pub fn is_valid_log_max_size(raw: &str) -> bool {
    let s = raw.trim();
    if s.len() < 2 || s.len() > 12 {
        return false;
    }
    let bytes = s.as_bytes();
    let unit = bytes[bytes.len() - 1].to_ascii_lowercase();
    if !matches!(unit, b'k' | b'm' | b'g') {
        return false;
    }
    let digits = &s[..s.len() - 1];
    if !digits.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    digits.parse::<u64>().is_ok_and(|n| n > 0)
}

pub fn is_valid_log_max_file(raw: &str) -> bool {
    let s = raw.trim();
    !s.is_empty()
        && s.bytes().all(|b| b.is_ascii_digit())
        && s.parse::<u32>().is_ok_and(|n| (1..=100).contains(&n))
}

#[derive(Debug, PartialEq, Eq)]
pub struct DeviceMapping {
    pub host: String,
    pub container: String,
    pub permissions: String,
}

fn is_valid_device_path(path: &str) -> bool {
    path.starts_with("/dev/")
        && path.len() > 5
        && path.len() <= 256
        && !path.contains("..")
        && !path
            .bytes()
            .any(|b| b.is_ascii_control() || b.is_ascii_whitespace())
}

/// 解析容器设备透传条目（`/dev/net/tun`、`host:container` 或 `host:container:rwm`）。
pub fn parse_device_mapping(raw: &str) -> Option<DeviceMapping> {
    let s = raw.trim();
    if s.is_empty() {
        return None;
    }
    let parts: Vec<&str> = s.split(':').collect();
    let (host, container, permissions) = match parts.as_slice() {
        [h] => (*h, *h, "rwm"),
        [h, c] => (*h, *c, "rwm"),
        [h, c, p] => (*h, *c, *p),
        _ => return None,
    };
    if !is_valid_device_path(host) || !is_valid_device_path(container) {
        return None;
    }
    if permissions.is_empty()
        || permissions.len() > 3
        || !permissions.bytes().all(|b| matches!(b, b'r' | b'w' | b'm'))
    {
        return None;
    }
    Some(DeviceMapping {
        host: host.to_string(),
        container: container.to_string(),
        permissions: permissions.to_string(),
    })
}

#[derive(Debug, Serialize)]
pub struct ImageSearchItem {
    pub name: String,
    pub description: String,
    pub star_count: u64,
    pub is_official: bool,
    pub is_automated: bool,
}

#[derive(Debug, Serialize)]
pub struct ImageInspectMeta {
    pub exposed_ports: Vec<String>,
    pub volumes: Vec<String>,
}

pub fn parse_image_inspect(val: &Value) -> ImageInspectMeta {
    let config = val.get("Config");
    let mut exposed_ports: Vec<String> = config
        .and_then(|c| c.get("ExposedPorts"))
        .and_then(Value::as_object)
        .map(|map| map.keys().cloned().collect())
        .unwrap_or_default();
    exposed_ports.sort_by_key(|k| {
        (
            k.split('/')
                .next()
                .and_then(|p| p.parse::<u16>().ok())
                .unwrap_or(u16::MAX),
            k.clone(),
        )
    });

    let mut volumes: Vec<String> = config
        .and_then(|c| c.get("Volumes"))
        .and_then(Value::as_object)
        .map(|map| {
            map.keys()
                .filter(|p| p.starts_with('/') && !p.contains(".."))
                .cloned()
                .collect()
        })
        .unwrap_or_default();
    volumes.sort();

    ImageInspectMeta {
        exposed_ports,
        volumes,
    }
}

#[derive(Debug, Serialize)]
pub struct VolumeSummary {
    pub name: String,
    pub driver: String,
    pub mountpoint: String,
    pub scope: String,
    pub created_at: String,
}

#[derive(Debug, Serialize)]
pub struct ContainerStats {
    pub cpu_percent: f64,
    pub mem_usage_bytes: u64,
    pub mem_limit_bytes: u64,
    pub mem_percent: f64,
    pub rx_bytes: u64,
    pub tx_bytes: u64,
    pub pids: u64,
}

pub fn parse_volumes(val: &Value) -> Vec<VolumeSummary> {
    let Some(arr) = val.get("Volumes").and_then(Value::as_array) else {
        return Vec::new();
    };
    arr.iter()
        .filter_map(|v| {
            let name = v.get("Name").and_then(Value::as_str)?.to_string();
            if name.is_empty() {
                return None;
            }
            Some(VolumeSummary {
                name,
                driver: v
                    .get("Driver")
                    .and_then(Value::as_str)
                    .unwrap_or("local")
                    .to_string(),
                mountpoint: v
                    .get("Mountpoint")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string(),
                scope: v
                    .get("Scope")
                    .and_then(Value::as_str)
                    .unwrap_or("local")
                    .to_string(),
                created_at: v
                    .get("CreatedAt")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string(),
            })
        })
        .collect()
}

pub fn parse_container_stats(val: &Value) -> ContainerStats {
    let cpu_total = val
        .pointer("/cpu_stats/cpu_usage/total_usage")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let pre_cpu_total = val
        .pointer("/precpu_stats/cpu_usage/total_usage")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let sys_cpu = val
        .pointer("/cpu_stats/system_cpu_usage")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let pre_sys_cpu = val
        .pointer("/precpu_stats/system_cpu_usage")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let online_cpus = val
        .pointer("/cpu_stats/online_cpus")
        .and_then(Value::as_u64)
        .filter(|&n| n > 0)
        .or_else(|| {
            val.pointer("/cpu_stats/cpu_usage/percpu_usage")
                .and_then(Value::as_array)
                .map(|a| a.len() as u64)
                .filter(|&n| n > 0)
        })
        .unwrap_or(1);

    let cpu_delta = cpu_total.saturating_sub(pre_cpu_total) as f64;
    let sys_delta = sys_cpu.saturating_sub(pre_sys_cpu) as f64;
    let cpu_percent = if sys_delta > 0.0 && cpu_delta > 0.0 {
        ((cpu_delta / sys_delta) * (online_cpus as f64) * 1000.0).round() / 10.0
    } else {
        0.0
    };

    let mem_usage_bytes = val
        .pointer("/memory_stats/usage")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let mem_cache = val
        .pointer("/memory_stats/stats/cache")
        .and_then(Value::as_u64)
        .or_else(|| {
            val.pointer("/memory_stats/stats/inactive_file")
                .and_then(Value::as_u64)
        })
        .unwrap_or(0);
    let net_mem = mem_usage_bytes.saturating_sub(mem_cache);
    let mem_limit_bytes = val
        .pointer("/memory_stats/limit")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let mem_percent = if mem_limit_bytes > 0 {
        (((net_mem as f64) / (mem_limit_bytes as f64)) * 1000.0).round() / 10.0
    } else {
        0.0
    };

    let mut rx_bytes = 0u64;
    let mut tx_bytes = 0u64;
    if let Some(nets) = val.get("networks").and_then(Value::as_object) {
        for iface in nets.values() {
            rx_bytes =
                rx_bytes.saturating_add(iface.get("rx_bytes").and_then(Value::as_u64).unwrap_or(0));
            tx_bytes =
                tx_bytes.saturating_add(iface.get("tx_bytes").and_then(Value::as_u64).unwrap_or(0));
        }
    }

    let pids = val
        .pointer("/pids_stats/current")
        .and_then(Value::as_u64)
        .unwrap_or(0);

    ContainerStats {
        cpu_percent,
        mem_usage_bytes: net_mem,
        mem_limit_bytes,
        mem_percent,
        rx_bytes,
        tx_bytes,
        pids,
    }
}

pub fn parse_image_search(val: &Value) -> Vec<ImageSearchItem> {
    let Some(arr) = val
        .as_array()
        .or_else(|| val.get("results").and_then(Value::as_array))
    else {
        return Vec::new();
    };
    arr.iter()
        .filter_map(|item| {
            let name = item
                .get("name")
                .or_else(|| item.get("repo_name"))
                .and_then(Value::as_str)?
                .trim()
                .to_string();
            if name.is_empty() {
                return None;
            }
            Some(ImageSearchItem {
                name,
                description: item
                    .get("description")
                    .or_else(|| item.get("short_description"))
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string(),
                star_count: item.get("star_count").and_then(Value::as_u64).unwrap_or(0),
                is_official: item
                    .get("is_official")
                    .and_then(Value::as_bool)
                    .unwrap_or(false),
                is_automated: item
                    .get("is_automated")
                    .and_then(Value::as_bool)
                    .unwrap_or(false),
            })
        })
        .collect()
}

#[derive(Debug, Serialize)]
pub struct ContainerDetail {
    pub id: String,
    pub name: String,
    pub image: String,
    pub state: String,
    pub restart_policy: String,
    pub network_mode: String,
    pub privileged: bool,
    pub cmd: Vec<String>,
    pub env: Vec<String>,
    pub ports: Vec<String>,
    pub port_specs: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub memory_mb: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cpus: Option<f64>,
    pub devices: Vec<String>,
    pub mounts: Vec<String>,
    pub mount_specs: Vec<String>,
    pub networks: Vec<String>,
    pub network_names: Vec<String>,
}

pub fn parse_container_detail(val: &Value) -> ContainerDetail {
    let id = val
        .get("Id")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let name = val
        .get("Name")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .trim_start_matches('/')
        .to_string();
    let config = val.get("Config");
    let host_config = val.get("HostConfig");
    let image = config
        .and_then(|c| c.get("Image"))
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let state = val
        .get("State")
        .and_then(|s| s.get("Status"))
        .and_then(Value::as_str)
        .unwrap_or("unknown")
        .to_string();
    let restart_policy = host_config
        .and_then(|h| h.get("RestartPolicy"))
        .and_then(|r| r.get("Name"))
        .and_then(Value::as_str)
        .unwrap_or("no")
        .to_string();
    let network_mode = host_config
        .and_then(|h| h.get("NetworkMode"))
        .and_then(Value::as_str)
        .unwrap_or("bridge")
        .to_string();
    let privileged = host_config
        .and_then(|h| h.get("Privileged"))
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let cmd = config
        .and_then(|c| c.get("Cmd"))
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(String::from)
                .collect()
        })
        .unwrap_or_default();
    let env = config
        .and_then(|c| c.get("Env"))
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(mask_sensitive_env)
                .collect()
        })
        .unwrap_or_default();

    let mut ports = Vec::new();
    let mut port_specs = Vec::new();
    let mut collect_port_map = |map: &serde_json::Map<String, Value>| {
        let mut sorted: Vec<(&String, &Value)> = map.iter().collect();
        sorted.sort_by_key(|(k, _)| {
            (
                k.split('/')
                    .next()
                    .and_then(|p| p.parse::<u16>().ok())
                    .unwrap_or(u16::MAX),
                k.as_str(),
            )
        });
        for (cont_key, bindings) in sorted {
            if let Some(arr) = bindings.as_array() {
                let mut added_binding = false;
                for item in arr {
                    let host_port = item
                        .get("HostPort")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .trim();
                    if host_port.is_empty() {
                        continue;
                    }
                    let display = format!("{host_port}->{cont_key}");
                    if !ports.contains(&display) {
                        ports.push(display);
                    }
                    let spec = format!("{host_port}:{cont_key}");
                    if !port_specs.contains(&spec) {
                        port_specs.push(spec);
                    }
                    added_binding = true;
                }
                if !added_binding && !ports.contains(cont_key) {
                    ports.push(cont_key.clone());
                }
            } else if !ports.contains(cont_key) {
                ports.push(cont_key.clone());
            }
        }
    };
    if let Some(map) = val
        .get("NetworkSettings")
        .and_then(|ns| ns.get("Ports"))
        .and_then(Value::as_object)
    {
        collect_port_map(map);
    }
    if let Some(map) = host_config
        .and_then(|h| h.get("PortBindings"))
        .and_then(Value::as_object)
    {
        collect_port_map(map);
    }

    let memory_mb = host_config
        .and_then(|h| h.get("Memory"))
        .and_then(Value::as_u64)
        .filter(|&bytes| bytes > 0)
        .map(|bytes| (bytes / (1024 * 1024)).max(1));
    let cpus = host_config
        .and_then(|h| h.get("NanoCpus"))
        .and_then(Value::as_u64)
        .filter(|&nano| nano > 0)
        .map(|nano| ((nano as f64 / 1_000_000_000.0) * 100.0).round() / 100.0);

    let mut devices = Vec::new();
    if let Some(arr) = host_config
        .and_then(|h| h.get("Devices"))
        .and_then(Value::as_array)
    {
        for item in arr {
            let Some(host) = item.get("PathOnHost").and_then(Value::as_str) else {
                continue;
            };
            let cont = item
                .get("PathInContainer")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .unwrap_or(host);
            let perm = item
                .get("CgroupPermissions")
                .and_then(Value::as_str)
                .unwrap_or("rwm");
            if host == cont && (perm.is_empty() || perm == "rwm") {
                devices.push(host.to_string());
            } else if perm.is_empty() || perm == "rwm" {
                devices.push(format!("{host}:{cont}"));
            } else {
                devices.push(format!("{host}:{cont}:{perm}"));
            }
        }
    }

    let mut mounts = Vec::new();
    let mut mount_specs = Vec::new();
    if let Some(arr) = val.get("Mounts").and_then(Value::as_array) {
        for m in arr {
            let Some(src) = m.get("Source").and_then(Value::as_str) else {
                continue;
            };
            let Some(dst) = m.get("Destination").and_then(Value::as_str) else {
                continue;
            };
            let rw = m.get("RW").and_then(Value::as_bool).unwrap_or(true);
            mounts.push(format!("{src}:{dst} ({})", if rw { "rw" } else { "ro" }));
            mount_specs.push(if rw {
                format!("{src}:{dst}")
            } else {
                format!("{src}:{dst}:ro")
            });
        }
    }

    let mut networks = Vec::new();
    let mut network_names = Vec::new();
    if let Some(map) = val
        .get("NetworkSettings")
        .and_then(|ns| ns.get("Networks"))
        .and_then(Value::as_object)
    {
        for (net, info) in map {
            network_names.push(net.clone());
            let ip = info.get("IPAddress").and_then(Value::as_str).unwrap_or("");
            if ip.is_empty() {
                networks.push(net.clone());
            } else {
                networks.push(format!("{net} ({ip})"));
            }
        }
    }

    ContainerDetail {
        id,
        name,
        image,
        state,
        restart_policy,
        network_mode,
        privileged,
        cmd,
        env,
        ports,
        port_specs,
        memory_mb,
        cpus,
        devices,
        mounts,
        mount_specs,
        networks,
        network_names,
    }
}

/// 屏蔽常见密钥/口令环境变量与含凭据的 DSN/URL，避免详情接口回显敏感明文。
pub fn mask_sensitive_env(entry: &str) -> String {
    let Some((k, v)) = entry.split_once('=') else {
        return entry.to_string();
    };
    let upper = k.to_ascii_uppercase();
    if upper.contains("PASS")
        || upper.contains("SECRET")
        || upper.contains("TOKEN")
        || upper.contains("KEY")
        || upper.contains("AUTH")
        || upper.contains("PWD")
        || upper.contains("CREDENTIAL")
        || upper.contains("JWT")
        || upper.contains("DSN")
        || (v.contains("://") && v.contains('@'))
    {
        format!("{k}=***")
    } else {
        entry.to_string()
    }
}

#[derive(Debug, Serialize)]
pub struct ContainerSummary {
    pub id: String,
    pub short_id: String,
    pub name: String,
    pub image: String,
    pub state: String,
    pub status: String,
    pub created_ts: i64,
    pub ports: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub compose_project: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub compose_service: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct ImageSummary {
    pub id: String,
    pub short_id: String,
    pub repo_tags: Vec<String>,
    pub size_bytes: u64,
    pub created_ts: i64,
}

#[derive(Debug, Serialize)]
pub struct NetworkSummary {
    pub id: String,
    pub short_id: String,
    pub name: String,
    pub driver: String,
    pub scope: String,
    pub internal: bool,
    pub containers_count: usize,
}

#[derive(Debug, Serialize)]
pub struct ComposeStackSummary {
    pub project: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub working_dir: Option<String>,
    pub total: usize,
    pub running: usize,
    pub services: Vec<String>,
}

pub fn parse_containers(val: &Value) -> Vec<ContainerSummary> {
    let Some(arr) = val.as_array() else {
        return Vec::new();
    };
    arr.iter()
        .map(|item| {
            let id = item
                .get("Id")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            let short_id: String = id.chars().take(12).collect();
            let name = item
                .get("Names")
                .and_then(Value::as_array)
                .and_then(|names| names.first())
                .and_then(Value::as_str)
                .map(|s| s.trim_start_matches('/').to_string())
                .unwrap_or_else(|| short_id.clone());
            let image = item
                .get("Image")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            let state = item
                .get("State")
                .and_then(Value::as_str)
                .unwrap_or("unknown")
                .to_string();
            let status = item
                .get("Status")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            let created_ts = item.get("Created").and_then(Value::as_i64).unwrap_or(0);
            let ports = item
                .get("Ports")
                .and_then(Value::as_array)
                .map(|list| {
                    list.iter()
                        .filter_map(|p| {
                            let priv_port = p.get("PrivatePort").and_then(Value::as_u64)?;
                            let typ = p.get("Type").and_then(Value::as_str).unwrap_or("tcp");
                            if let Some(pub_port) = p.get("PublicPort").and_then(Value::as_u64) {
                                Some(format!("{pub_port}->{priv_port}/{typ}"))
                            } else {
                                Some(format!("{priv_port}/{typ}"))
                            }
                        })
                        .collect()
                })
                .unwrap_or_default();
            let labels = item.get("Labels");
            let compose_project = labels
                .and_then(|l| l.get("com.docker.compose.project"))
                .and_then(Value::as_str)
                .map(String::from);
            let compose_service = labels
                .and_then(|l| l.get("com.docker.compose.service"))
                .and_then(Value::as_str)
                .map(String::from);
            ContainerSummary {
                id,
                short_id,
                name,
                image,
                state,
                status,
                created_ts,
                ports,
                compose_project,
                compose_service,
            }
        })
        .collect()
}

pub fn parse_images(val: &Value) -> Vec<ImageSummary> {
    let Some(arr) = val.as_array() else {
        return Vec::new();
    };
    arr.iter()
        .map(|item| {
            let id = item
                .get("Id")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            let stripped = id.strip_prefix("sha256:").unwrap_or(&id);
            let short_id: String = stripped.chars().take(12).collect();
            let repo_tags = item
                .get("RepoTags")
                .and_then(Value::as_array)
                .map(|tags| {
                    tags.iter()
                        .filter_map(Value::as_str)
                        .map(String::from)
                        .collect()
                })
                .unwrap_or_default();
            let size_bytes = item.get("Size").and_then(Value::as_u64).unwrap_or(0);
            let created_ts = item.get("Created").and_then(Value::as_i64).unwrap_or(0);
            ImageSummary {
                id,
                short_id,
                repo_tags,
                size_bytes,
                created_ts,
            }
        })
        .collect()
}

/// 解析网络列表并在 Docker 29+ 省略 `Containers` 字段时，回退从 `/containers/json?all=1` 统计各网络接入容器数。
pub fn parse_networks_with_containers(
    val: &Value,
    containers_val: Option<&Value>,
) -> Vec<NetworkSummary> {
    let Some(arr) = val.as_array() else {
        return Vec::new();
    };
    let mut count_by_id: BTreeMap<String, usize> = BTreeMap::new();
    let mut count_by_name: BTreeMap<String, usize> = BTreeMap::new();
    if let Some(containers) = containers_val.and_then(Value::as_array) {
        for c in containers {
            if let Some(nets) = c
                .pointer("/NetworkSettings/Networks")
                .and_then(Value::as_object)
            {
                for (net_name, net_info) in nets {
                    *count_by_name.entry(net_name.clone()).or_insert(0) += 1;
                    if let Some(net_id) = net_info
                        .get("NetworkID")
                        .and_then(Value::as_str)
                        .filter(|s| !s.is_empty())
                    {
                        *count_by_id.entry(net_id.to_string()).or_insert(0) += 1;
                    }
                }
            }
        }
    }
    arr.iter()
        .map(|item| {
            let id = item
                .get("Id")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            let short_id: String = id.chars().take(12).collect();
            let name = item
                .get("Name")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            let driver = item
                .get("Driver")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            let scope = item
                .get("Scope")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            let internal = item
                .get("Internal")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let raw_count = item
                .get("Containers")
                .and_then(Value::as_object)
                .map_or(0, |m| m.len());
            let computed_count = count_by_id
                .get(&id)
                .copied()
                .filter(|&n| n > 0)
                .or_else(|| count_by_name.get(&name).copied())
                .unwrap_or(0);
            NetworkSummary {
                id,
                short_id,
                name,
                driver,
                scope,
                internal,
                containers_count: raw_count.max(computed_count),
            }
        })
        .collect()
}

pub fn aggregate_compose_stacks(val: &Value) -> Vec<ComposeStackSummary> {
    let Some(arr) = val.as_array() else {
        return Vec::new();
    };
    let mut stacks: BTreeMap<String, ComposeStackSummary> = BTreeMap::new();
    for item in arr {
        let Some(labels) = item.get("Labels") else {
            continue;
        };
        let Some(project) = labels
            .get("com.docker.compose.project")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        let working_dir = labels
            .get("com.docker.compose.project.working_dir")
            .and_then(Value::as_str)
            .map(String::from);
        let service = labels
            .get("com.docker.compose.service")
            .and_then(Value::as_str)
            .map(String::from);
        let is_running = item
            .get("State")
            .and_then(Value::as_str)
            .is_some_and(|s| s.eq_ignore_ascii_case("running"));

        let entry = stacks
            .entry(project.to_string())
            .or_insert_with(|| ComposeStackSummary {
                project: project.to_string(),
                working_dir: working_dir.clone(),
                total: 0,
                running: 0,
                services: Vec::new(),
            });
        entry.total += 1;
        if is_running {
            entry.running += 1;
        }
        if entry.working_dir.is_none() {
            entry.working_dir = working_dir;
        }
        if let Some(svc) = service {
            if !entry.services.contains(&svc) {
                entry.services.push(svc);
            }
        }
    }
    stacks.into_values().collect()
}
