use bytes::Bytes;
use http_body_util::{BodyExt, Full};
use hyper::body::Incoming;
use hyper::{Method, Request, Response, StatusCode};
use hyper_util::rt::TokioIo;
use serde::Serialize;
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tokio::net::UnixStream;

const DOCKER_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_BODY_BYTES: usize = 4 * 1024 * 1024;

#[derive(Debug)]
pub enum DockerError {
    Unavailable(String),
    NotFound(String),
    Conflict(String),
    BadRequest(String),
    Upstream(String),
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

    pub async fn request_raw(
        &self,
        method: Method,
        path_and_query: &str,
        body: Option<Bytes>,
    ) -> Result<(StatusCode, Bytes), DockerError> {
        let stream = tokio::time::timeout(DOCKER_TIMEOUT, UnixStream::connect(&self.socket_path))
            .await
            .map_err(|_| DockerError::Unavailable("Docker socket connect timed out".into()))?
            .map_err(|e| DockerError::Unavailable(format!("Docker daemon unreachable: {e}")))?;

        let io = TokioIo::new(stream);
        let (mut sender, conn) = hyper::client::conn::http1::handshake(io)
            .await
            .map_err(|e| DockerError::Upstream(format!("Docker handshake failed: {e}")))?;

        tokio::spawn(async move {
            let _ = conn.await;
        });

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
            tokio::time::timeout(DOCKER_TIMEOUT, sender.send_request(req))
                .await
                .map_err(|_| DockerError::Upstream("Docker request timed out".into()))?
                .map_err(|e| DockerError::Upstream(format!("Docker request failed: {e}")))?;

        let status = resp.status();
        let collected = tokio::time::timeout(DOCKER_TIMEOUT, collect_limited(resp.into_body()))
            .await
            .map_err(|_| DockerError::Upstream("Docker response body timed out".into()))??;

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

async fn collect_limited(mut body: Incoming) -> Result<Bytes, DockerError> {
    let mut out = Vec::new();
    while let Some(frame_res) = body.frame().await {
        let frame = frame_res.map_err(|e| DockerError::Upstream(e.to_string()))?;
        if let Some(chunk) = frame.data_ref() {
            if out.len().saturating_add(chunk.len()) > MAX_BODY_BYTES {
                return Err(DockerError::Upstream(
                    "Docker response exceeded 4 MiB safety limit".into(),
                ));
            }
            out.extend_from_slice(chunk);
        }
    }
    Ok(Bytes::from(out))
}

fn map_status_error(status: StatusCode, body: &[u8]) -> Result<(), DockerError> {
    if status.is_success() || status == StatusCode::NOT_MODIFIED {
        return Ok(());
    }
    let msg = serde_json::from_slice::<Value>(body)
        .ok()
        .and_then(|v| v.get("message").and_then(Value::as_str).map(String::from))
        .unwrap_or_else(|| format!("Docker API returned HTTP {}", status.as_u16()));
    match status {
        StatusCode::NOT_FOUND => Err(DockerError::NotFound(msg)),
        StatusCode::CONFLICT => Err(DockerError::Conflict(msg)),
        StatusCode::BAD_REQUEST => Err(DockerError::BadRequest(msg)),
        _ => Err(DockerError::Upstream(msg)),
    }
}

pub fn is_valid_docker_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && !id.contains("..")
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b':' | b'-' | b'@'))
}

pub fn is_valid_image_ref(image: &str) -> bool {
    !image.is_empty()
        && image.len() <= 255
        && !image.contains("..")
        && image.bytes().all(|b| {
            b.is_ascii_alphanumeric() || matches!(b, b'/' | b':' | b'.' | b'_' | b'-' | b'@')
        })
}

pub fn is_valid_search_term(term: &str) -> bool {
    let trimmed = term.trim();
    !trimmed.is_empty()
        && trimmed.len() <= 128
        && trimmed
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'/' | b'.' | b'_' | b'-' | b' '))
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
    let Some(arr) = val.as_array() else {
        return Vec::new();
    };
    arr.iter()
        .filter_map(|item| {
            let name = item.get("name").and_then(Value::as_str)?.to_string();
            if name.is_empty() {
                return None;
            }
            Some(ImageSearchItem {
                name,
                description: item
                    .get("description")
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

pub fn is_valid_project_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && !name.contains("..")
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
}

#[derive(Debug, Serialize)]
pub struct ContainerDetail {
    pub id: String,
    pub name: String,
    pub image: String,
    pub state: String,
    pub restart_policy: String,
    pub cmd: Vec<String>,
    pub env: Vec<String>,
    pub mounts: Vec<String>,
    pub networks: Vec<String>,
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
    let restart_policy = val
        .get("HostConfig")
        .and_then(|h| h.get("RestartPolicy"))
        .and_then(|r| r.get("Name"))
        .and_then(Value::as_str)
        .unwrap_or("no")
        .to_string();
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
    let mounts = val
        .get("Mounts")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|m| {
                    let src = m.get("Source").and_then(Value::as_str)?;
                    let dst = m.get("Destination").and_then(Value::as_str)?;
                    let rw = m.get("RW").and_then(Value::as_bool).unwrap_or(true);
                    Some(format!("{src}:{dst} ({})", if rw { "rw" } else { "ro" }))
                })
                .collect()
        })
        .unwrap_or_default();
    let networks = val
        .get("NetworkSettings")
        .and_then(|ns| ns.get("Networks"))
        .and_then(Value::as_object)
        .map(|map| {
            map.iter()
                .map(|(net, info)| {
                    let ip = info.get("IPAddress").and_then(Value::as_str).unwrap_or("");
                    if ip.is_empty() {
                        net.clone()
                    } else {
                        format!("{net} ({ip})")
                    }
                })
                .collect()
        })
        .unwrap_or_default();

    ContainerDetail {
        id,
        name,
        image,
        state,
        restart_policy,
        cmd,
        env,
        mounts,
        networks,
    }
}

/// 屏蔽常见密钥/口令环境变量明文，避免在详情接口意外回显敏感凭据。
fn mask_sensitive_env(entry: &str) -> String {
    let Some((k, _)) = entry.split_once('=') else {
        return entry.to_string();
    };
    let upper = k.to_ascii_uppercase();
    if upper.contains("PASS")
        || upper.contains("SECRET")
        || upper.contains("TOKEN")
        || upper.contains("KEY")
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

pub fn parse_networks(val: &Value) -> Vec<NetworkSummary> {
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
            let containers_count = item
                .get("Containers")
                .and_then(Value::as_object)
                .map_or(0, |m| m.len());
            NetworkSummary {
                id,
                short_id,
                name,
                driver,
                scope,
                internal,
                containers_count,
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
