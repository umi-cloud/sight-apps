use crate::docker::{
    collect_limited, extract_docker_error_message, normalize_pull_image_ref, percent_encode_query,
    DockerClient, DOCKER_CONNECT_TIMEOUT, DOCKER_REQUEST_TIMEOUT,
};
use axum::extract::ws::{Message, WebSocket};
use bytes::Bytes;
use http_body_util::{BodyExt, Full};
use hyper::{Method, Request};
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::process::Stdio;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::UnixStream;

const MAX_PENDING_BYTES: usize = 256 * 1024;
const MAX_LINE_BYTES: usize = 16 * 1024;
const COMPOSE_STREAM_TIMEOUT: Duration = Duration::from_secs(300);

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum ExecControlMsg {
    Resize { cols: u16, rows: u16 },
    Ping,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LogStreamMode {
    Multiplexed,
    Tty,
}

/// 实时流式推送容器日志：先通过容器 inspect 获取精确 `Config.Tty` 标志，严控缓冲上限避免 OOM。
pub async fn stream_container_logs(
    mut ws: WebSocket,
    client: DockerClient,
    container_id: String,
    tail: u32,
) {
    let mode = match client
        .get_json(&format!("/containers/{container_id}/json"))
        .await
    {
        Ok(detail) => {
            if detail
                .pointer("/Config/Tty")
                .and_then(Value::as_bool)
                .unwrap_or(false)
            {
                LogStreamMode::Tty
            } else {
                LogStreamMode::Multiplexed
            }
        }
        Err(e) => {
            let _ = send_ws_json(
                &mut ws,
                &json!({ "type": "error", "code": "bad_gateway", "message": e.message() }),
            )
            .await;
            return;
        }
    };

    let mut sender = match client.connect_http1().await {
        Ok(s) => s,
        Err(e) => {
            let _ = send_ws_json(
                &mut ws,
                &json!({ "type": "error", "code": "bad_gateway", "message": e.message() }),
            )
            .await;
            return;
        }
    };

    let uri = format!("/containers/{container_id}/logs?stdout=1&stderr=1&follow=1&tail={tail}");
    let req = match Request::builder()
        .method(Method::GET)
        .uri(uri)
        .header("Host", "localhost")
        .body(Full::new(Bytes::new()))
    {
        Ok(r) => r,
        Err(_) => return,
    };

    let resp = match tokio::time::timeout(DOCKER_REQUEST_TIMEOUT, sender.send_request(req)).await {
        Ok(Ok(r)) if r.status().is_success() => r,
        Ok(Ok(r)) => {
            let status = r.status();
            let err_bytes = collect_limited(r.into_body(), 16 * 1024)
                .await
                .unwrap_or_default();
            let msg = extract_docker_error_message(status, &err_bytes);
            let _ = send_ws_json(
                &mut ws,
                &json!({ "type": "error", "code": "bad_gateway", "message": msg }),
            )
            .await;
            return;
        }
        Ok(Err(e)) => {
            let _ = send_ws_json(
                &mut ws,
                &json!({ "type": "error", "code": "bad_gateway", "message": e.to_string() }),
            )
            .await;
            return;
        }
        Err(_) => {
            let _ = send_ws_json(
                &mut ws,
                &json!({ "type": "error", "code": "gateway_timeout", "message": "Docker logs request timed out" }),
            )
            .await;
            return;
        }
    };

    let mut body = resp.into_body();
    let mut pending = Vec::<u8>::new();

    loop {
        tokio::select! {
            frame = body.frame() => {
                match frame {
                    Some(Ok(f)) => {
                        if let Some(chunk) = f.data_ref() {
                            if pending.len().saturating_add(chunk.len()) > MAX_PENDING_BYTES {
                                let _ = send_ws_json(&mut ws, &json!({
                                    "type": "error",
                                    "code": "bad_gateway",
                                    "message": "Log stream buffer limit exceeded"
                                })).await;
                                return;
                            }
                            pending.extend_from_slice(chunk);
                            match drain_docker_log_frames(&mut pending, mode) {
                                Ok(lines) => {
                                    for (stream_name, line) in lines {
                                        if !send_ws_json(&mut ws, &json!({
                                            "type": "log",
                                            "stream": stream_name,
                                            "line": line,
                                        })).await {
                                            return;
                                        }
                                    }
                                }
                                Err(msg) => {
                                    let _ = send_ws_json(&mut ws, &json!({
                                        "type": "error",
                                        "code": "bad_gateway",
                                        "message": msg
                                    })).await;
                                    return;
                                }
                            }
                        }
                    }
                    Some(Err(e)) => {
                        let _ = send_ws_json(&mut ws, &json!({
                            "type": "error",
                            "code": "bad_gateway",
                            "message": e.to_string()
                        })).await;
                        break;
                    }
                    None => {
                        if mode == LogStreamMode::Tty && !pending.is_empty() {
                            let tail_line = String::from_utf8_lossy(&pending).trim_end_matches('\r').to_string();
                            if !tail_line.is_empty() {
                                let _ = send_ws_json(&mut ws, &json!({
                                    "type": "log",
                                    "stream": "stdout",
                                    "line": tail_line,
                                })).await;
                            }
                        }
                        break;
                    }
                }
            }
            incoming = ws.recv() => {
                match incoming {
                    Some(Ok(Message::Ping(p))) => {
                        if ws.send(Message::Pong(p)).await.is_err() {
                            break;
                        }
                    }
                    Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                    _ => {}
                }
            }
        }
    }
}

/// 按明确流模式解析 Docker 日志帧：
/// - Multiplexed: 严格解码 8 字节头 `[stream_type, 0, 0, 0, len_be_u32]`，帧长超限返回错误防止死锁；
/// - Tty: 按 `\n` 或 `\r` 切行，单行超 `MAX_LINE_BYTES` 时强制刷新防 OOM。
pub fn drain_docker_log_frames(
    buf: &mut Vec<u8>,
    mode: LogStreamMode,
) -> Result<Vec<(&'static str, String)>, String> {
    let mut out = Vec::new();
    match mode {
        LogStreamMode::Multiplexed => {
            while buf.len() >= 8 {
                if !matches!(buf[0], 0..=2) || buf[1] != 0 || buf[2] != 0 || buf[3] != 0 {
                    return Err("Malformed Docker multiplexed log frame header".into());
                }
                let len = u32::from_be_bytes([buf[4], buf[5], buf[6], buf[7]]) as usize;
                if len > MAX_PENDING_BYTES {
                    return Err(format!(
                        "Docker log frame length {len} exceeds safety limit"
                    ));
                }
                if buf.len() < 8 + len {
                    break;
                }
                let stream = if buf[0] == 2 { "stderr" } else { "stdout" };
                let payload = String::from_utf8_lossy(&buf[8..8 + len]);
                for line in payload.split('\n') {
                    let trimmed = line.trim_end_matches('\r');
                    if !trimmed.is_empty() {
                        out.push((stream, trimmed.to_string()));
                    }
                }
                buf.drain(..8 + len);
            }
        }
        LogStreamMode::Tty => {
            while !buf.is_empty() {
                if let Some(pos) = buf.iter().position(|&b| b == b'\n') {
                    let line = String::from_utf8_lossy(&buf[..pos])
                        .trim_end_matches('\r')
                        .to_string();
                    buf.drain(..=pos);
                    out.push(("stdout", line));
                } else if buf.len() >= MAX_LINE_BYTES {
                    let split_at = buf
                        .iter()
                        .rposition(|&b| b == b'\r')
                        .unwrap_or(MAX_LINE_BYTES);
                    let take = if split_at == 0 {
                        MAX_LINE_BYTES
                    } else {
                        split_at
                    };
                    let line = String::from_utf8_lossy(&buf[..take])
                        .trim_end_matches('\r')
                        .to_string();
                    let drain_end =
                        if split_at > 0 && split_at < buf.len() && buf[split_at] == b'\r' {
                            split_at + 1
                        } else {
                            take
                        };
                    buf.drain(..drain_end);
                    if !line.is_empty() {
                        out.push(("stdout", line));
                    }
                } else {
                    break;
                }
            }
        }
    }
    Ok(out)
}

/// 交互式 `docker exec` PTY 终端桥接：
/// - 连接/升级均有明确超时；
/// - resize 异步执行不阻塞 PTY 读写循环；
/// - 退出前查询 `/exec/{id}/json` 返回真实退出码。
pub async fn stream_container_exec(
    mut ws: WebSocket,
    client: DockerClient,
    container_id: String,
    shell: &'static str,
) {
    let create_payload = json!({
        "AttachStdin": true,
        "AttachStdout": true,
        "AttachStderr": true,
        "Tty": true,
        "Cmd": [shell]
    });
    let created = match client
        .post_json(
            &format!("/containers/{container_id}/exec"),
            Some(&create_payload),
        )
        .await
    {
        Ok(v) => v,
        Err(e) => {
            let _ = send_ws_json(
                &mut ws,
                &json!({ "type": "error", "code": "bad_gateway", "message": e.message() }),
            )
            .await;
            return;
        }
    };

    let Some(exec_id) = created.get("Id").and_then(Value::as_str).map(String::from) else {
        let _ = send_ws_json(
            &mut ws,
            &json!({ "type": "error", "code": "bad_gateway", "message": "Docker did not return exec id" }),
        )
        .await;
        return;
    };

    let mut unix = match tokio::time::timeout(
        DOCKER_CONNECT_TIMEOUT,
        UnixStream::connect(client.socket_path()),
    )
    .await
    {
        Ok(Ok(s)) => s,
        Ok(Err(e)) => {
            let _ = send_ws_json(
                &mut ws,
                &json!({ "type": "error", "code": "bad_gateway", "message": format!("Docker daemon unreachable: {e}") }),
            )
            .await;
            return;
        }
        Err(_) => {
            let _ = send_ws_json(
                &mut ws,
                &json!({ "type": "error", "code": "gateway_timeout", "message": "Docker exec connect timed out" }),
            )
            .await;
            return;
        }
    };

    let start_body = r#"{"Detach":false,"Tty":true}"#;
    let raw_req = format!(
        "POST /exec/{exec_id}/start HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nConnection: Upgrade\r\nUpgrade: tcp\r\nContent-Length: {}\r\n\r\n{}",
        start_body.len(),
        start_body
    );
    if tokio::time::timeout(DOCKER_CONNECT_TIMEOUT, unix.write_all(raw_req.as_bytes()))
        .await
        .map_or(true, |r| r.is_err())
    {
        let _ = send_ws_json(
            &mut ws,
            &json!({ "type": "error", "code": "bad_gateway", "message": "Failed to start Docker exec stream" }),
        )
        .await;
        return;
    }

    // 读取 HTTP 101 响应头并保留升级后已读到的首包负载
    let mut header_buf = Vec::with_capacity(512);
    let mut tmp = [0u8; 512];
    let header_end = match tokio::time::timeout(DOCKER_REQUEST_TIMEOUT, async {
        loop {
            let n = unix.read(&mut tmp).await.ok()?;
            if n == 0 {
                return None;
            }
            header_buf.extend_from_slice(&tmp[..n]);
            if let Some(pos) = find_header_end(&header_buf) {
                return Some(pos);
            }
            if header_buf.len() > 8192 {
                return None;
            }
        }
    })
    .await
    {
        Ok(Some(pos)) => pos,
        _ => {
            let _ = send_ws_json(
                &mut ws,
                &json!({ "type": "error", "code": "bad_gateway", "message": "Docker exec upgrade timed out or closed" }),
            )
            .await;
            return;
        }
    };

    let status_line = String::from_utf8_lossy(&header_buf[..header_end]);
    if !status_line.starts_with("HTTP/1.1 101") {
        let _ = send_ws_json(
            &mut ws,
            &json!({ "type": "error", "code": "bad_gateway", "message": "Docker exec upgrade failed" }),
        )
        .await;
        return;
    }

    let leftover = &header_buf[header_end + 4..];
    if !leftover.is_empty()
        && ws
            .send(Message::Binary(Bytes::copy_from_slice(leftover)))
            .await
            .is_err()
    {
        return;
    }

    let (mut u_read, mut u_write) = unix.into_split();
    let mut read_buf = [0u8; 4096];

    loop {
        tokio::select! {
            res = u_read.read(&mut read_buf) => {
                match res {
                    Ok(0) => {
                        let code = query_exec_exit_code(&client, &exec_id).await;
                        let _ = send_ws_json(&mut ws, &json!({ "type": "exit", "code": code })).await;
                        break;
                    }
                    Err(e) => {
                        let _ = send_ws_json(&mut ws, &json!({
                            "type": "error",
                            "code": "bad_gateway",
                            "message": format!("Exec stream read error: {e}")
                        })).await;
                        break;
                    }
                    Ok(n) => {
                        if ws.send(Message::Binary(Bytes::copy_from_slice(&read_buf[..n]))).await.is_err() {
                            break;
                        }
                    }
                }
            }
            incoming = ws.recv() => {
                match incoming {
                    Some(Ok(Message::Binary(data))) => {
                        if u_write.write_all(&data).await.is_err() {
                            break;
                        }
                    }
                    Some(Ok(Message::Text(text))) => {
                        if let Ok(ctrl) = serde_json::from_str::<ExecControlMsg>(&text) {
                            match ctrl {
                                ExecControlMsg::Resize { cols, rows } => {
                                    let c = cols.clamp(20, 400);
                                    let r = rows.clamp(5, 200);
                                    let resize_client = client.clone();
                                    let resize_id = exec_id.clone();
                                    tokio::spawn(async move {
                                        let _ = tokio::time::timeout(
                                            Duration::from_secs(3),
                                            resize_client.post_json(
                                                &format!("/exec/{resize_id}/resize?h={r}&w={c}"),
                                                None,
                                            ),
                                        )
                                        .await;
                                    });
                                }
                                ExecControlMsg::Ping => {
                                    let _ = send_ws_json(&mut ws, &json!({ "type": "pong" })).await;
                                }
                            }
                        }
                    }
                    Some(Ok(Message::Ping(p))) => {
                        if ws.send(Message::Pong(p)).await.is_err() {
                            break;
                        }
                    }
                    Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                    _ => {}
                }
            }
        }
    }
}

async fn query_exec_exit_code(client: &DockerClient, exec_id: &str) -> i64 {
    match tokio::time::timeout(
        Duration::from_secs(3),
        client.get_json(&format!("/exec/{exec_id}/json")),
    )
    .await
    {
        Ok(Ok(info)) => info.get("ExitCode").and_then(Value::as_i64).unwrap_or(0),
        _ => 0,
    }
}

fn find_header_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n")
}

/// 流式拉取镜像：支持客户端随时取消、有界缓冲与 EOF 残余行校验。
pub async fn stream_image_pull(mut ws: WebSocket, client: DockerClient, image: String) {
    let mut sender = match client.connect_http1().await {
        Ok(s) => s,
        Err(e) => {
            let _ = send_ws_json(
                &mut ws,
                &json!({ "type": "error", "code": "bad_gateway", "message": e.message() }),
            )
            .await;
            return;
        }
    };

    let normalized = normalize_pull_image_ref(&image);
    let encoded = percent_encode_query(&normalized);
    let req = match Request::builder()
        .method(Method::POST)
        .uri(format!("/images/create?fromImage={encoded}"))
        .header("Host", "localhost")
        .body(Full::new(Bytes::new()))
    {
        Ok(r) => r,
        Err(_) => return,
    };

    // 发送请求阶段同步监听客户端断开与心跳帧，避免 Ping/Pong 误中止拉取
    let send_fut = sender.send_request(req);
    tokio::pin!(send_fut);
    let deadline = tokio::time::sleep(Duration::from_secs(60));
    tokio::pin!(deadline);

    let resp = loop {
        tokio::select! {
            res = &mut send_fut => {
                match res {
                    Ok(r) if r.status().is_success() => break r,
                    Ok(r) => {
                        let status = r.status();
                        let err_bytes = collect_limited(r.into_body(), 16 * 1024).await.unwrap_or_default();
                        let msg = extract_docker_error_message(status, &err_bytes);
                        let _ = send_ws_json(&mut ws, &json!({ "type": "error", "code": "bad_gateway", "message": msg })).await;
                        return;
                    }
                    Err(e) => {
                        let _ = send_ws_json(&mut ws, &json!({ "type": "error", "code": "bad_gateway", "message": e.to_string() })).await;
                        return;
                    }
                }
            }
            _ = &mut deadline => {
                let _ = send_ws_json(&mut ws, &json!({ "type": "error", "code": "gateway_timeout", "message": "Docker pull header timed out" })).await;
                return;
            }
            incoming = ws.recv() => {
                match incoming {
                    Some(Ok(Message::Ping(p))) => {
                        if ws.send(Message::Pong(p)).await.is_err() {
                            return;
                        }
                    }
                    Some(Ok(Message::Close(_))) | None | Some(Err(_)) => return,
                    _ => {}
                }
            }
        }
    };

    let mut body = resp.into_body();
    let mut pending = Vec::<u8>::new();
    let mut had_error = false;

    loop {
        tokio::select! {
            frame = body.frame() => {
                match frame {
                    Some(Ok(f)) => {
                        if let Some(chunk) = f.data_ref() {
                            if pending.len().saturating_add(chunk.len()) > MAX_PENDING_BYTES {
                                let _ = send_ws_json(&mut ws, &json!({
                                    "type": "error",
                                    "code": "bad_gateway",
                                    "message": "Image pull progress buffer limit exceeded"
                                })).await;
                                return;
                            }
                            pending.extend_from_slice(chunk);
                            while let Some(pos) = pending.iter().position(|&b| b == b'\n') {
                                let raw = String::from_utf8_lossy(&pending[..pos]).trim().to_string();
                                pending.drain(..=pos);
                                if !handle_pull_json_line(&mut ws, &raw).await {
                                    return;
                                }
                            }
                        }
                    }
                    Some(Err(e)) => {
                        had_error = true;
                        let _ = send_ws_json(&mut ws, &json!({
                            "type": "error",
                            "code": "bad_gateway",
                            "message": e.to_string()
                        })).await;
                        break;
                    }
                    None => {
                        let tail = String::from_utf8_lossy(&pending).trim().to_string();
                        if !tail.is_empty() && !handle_pull_json_line(&mut ws, &tail).await {
                            return;
                        }
                        break;
                    }
                }
            }
            incoming = ws.recv() => {
                match incoming {
                    Some(Ok(Message::Ping(p))) => {
                        if ws.send(Message::Pong(p)).await.is_err() {
                            return;
                        }
                    }
                    Some(Ok(Message::Close(_))) | None | Some(Err(_)) => return,
                    _ => {}
                }
            }
        }
    }

    if !had_error {
        let _ = send_ws_json(
            &mut ws,
            &json!({ "type": "done", "data": { "image": image } }),
        )
        .await;
    }
}

async fn handle_pull_json_line(ws: &mut WebSocket, raw: &str) -> bool {
    if raw.is_empty() {
        return true;
    }
    let Ok(v) = serde_json::from_str::<Value>(raw) else {
        return true;
    };
    if let Some(err_msg) = v.get("error").and_then(Value::as_str) {
        let _ = send_ws_json(
            ws,
            &json!({ "type": "error", "code": "bad_gateway", "message": err_msg }),
        )
        .await;
        return false;
    }
    let status = v.get("status").and_then(Value::as_str).unwrap_or("");
    let id = v.get("id").and_then(Value::as_str).unwrap_or("");
    let progress = v.get("progress").and_then(Value::as_str).unwrap_or("");
    let line = if id.is_empty() {
        format!("{status} {progress}").trim().to_string()
    } else {
        format!("{id}: {status} {progress}").trim().to_string()
    };
    if !line.is_empty() {
        return send_ws_json(ws, &json!({ "type": "log", "line": line })).await;
    }
    true
}

fn resolve_compose_command_from(
    plugin_paths: &[&str],
    docker_bin: &str,
    standalone_bins: &[&'static str],
) -> Option<(&'static str, Vec<&'static str>)> {
    let has_plugin = plugin_paths
        .iter()
        .any(|p| std::path::Path::new(p).is_file());
    if has_plugin && std::path::Path::new(docker_bin).is_file() {
        return Some(("/usr/bin/docker", vec!["compose"]));
    }
    for bin in standalone_bins {
        if std::path::Path::new(bin).is_file() {
            return Some((bin, vec![]));
        }
    }
    None
}

/// 解析可用 Compose 命令（仅在检测到真实 `docker-compose` 插件或独立二进制时返回可用，避免仅装 `docker` CLI 时误判）。
pub fn resolve_compose_command() -> Option<(&'static str, Vec<&'static str>)> {
    resolve_compose_command_from(
        &[
            "/usr/libexec/docker/cli-plugins/docker-compose",
            "/usr/lib/docker/cli-plugins/docker-compose",
            "/usr/local/lib/docker/cli-plugins/docker-compose",
        ],
        "/usr/bin/docker",
        &["/usr/bin/docker-compose", "/usr/local/bin/docker-compose"],
    )
}

pub fn build_compose_command(
    socket_path: &std::path::Path,
    project: &str,
    file_path: &std::path::Path,
    subargs: &[&str],
) -> Result<tokio::process::Command, String> {
    let Some((bin, prefix)) = resolve_compose_command() else {
        return Err("Neither docker compose plugin nor docker-compose binary was found".into());
    };
    let mut cmd = tokio::process::Command::new(bin);
    let home = std::env::var("HOME").unwrap_or_else(|_| "/root".into());
    cmd.env_clear()
        .env("PATH", "/usr/sbin:/usr/bin:/sbin:/bin")
        .env("HOME", home)
        .env("DOCKER_HOST", format!("unix://{}", socket_path.display()))
        .args(prefix)
        .args(["-p", project, "-f"])
        .arg(file_path)
        .args(subargs)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    Ok(cmd)
}

/// WebSocket 流式执行 Compose `up -d` / `down`，彻底规避 `sightd` 10s HTTP 反代超时并实时推送输出。
pub async fn stream_compose_cmd(
    mut ws: WebSocket,
    client: DockerClient,
    project: String,
    file_path: PathBuf,
    action: &'static str,
) {
    let subargs: &[&str] = match action {
        "deploy" => &["up", "-d"],
        "down" => &["down"],
        _ => {
            let _ = send_ws_json(
                &mut ws,
                &json!({ "type": "error", "code": "invalid_input", "message": "Unsupported compose stream action" }),
            )
            .await;
            return;
        }
    };

    let mut cmd = match build_compose_command(client.socket_path(), &project, &file_path, subargs) {
        Ok(c) => c,
        Err(msg) => {
            let _ = send_ws_json(
                &mut ws,
                &json!({ "type": "error", "code": "bad_gateway", "message": msg }),
            )
            .await;
            return;
        }
    };

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            let _ = send_ws_json(
                &mut ws,
                &json!({ "type": "error", "code": "bad_gateway", "message": format!("Failed to spawn compose command: {e}") }),
            )
            .await;
            return;
        }
    };

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let mut out_lines = stdout.map(|s| BufReader::new(s).lines());
    let mut err_lines = stderr.map(|s| BufReader::new(s).lines());
    let deadline = tokio::time::sleep(COMPOSE_STREAM_TIMEOUT);
    tokio::pin!(deadline);

    let mut out_done = out_lines.is_none();
    let mut err_done = err_lines.is_none();
    let mut last_err_line = String::new();

    while !out_done || !err_done {
        tokio::select! {
            _ = &mut deadline => {
                let _ = child.kill().await;
                let _ = send_ws_json(&mut ws, &json!({
                    "type": "error",
                    "code": "gateway_timeout",
                    "message": "Compose operation timed out"
                })).await;
                return;
            }
            line = async {
                match out_lines.as_mut() {
                    Some(l) => l.next_line().await,
                    None => std::future::pending().await,
                }
            }, if !out_done => {
                match line {
                    Ok(Some(text)) => {
                        if !send_ws_json(&mut ws, &json!({ "type": "log", "stream": "stdout", "line": text })).await {
                            let _ = child.kill().await;
                            return;
                        }
                    }
                    _ => { out_done = true; }
                }
            }
            line = async {
                match err_lines.as_mut() {
                    Some(l) => l.next_line().await,
                    None => std::future::pending().await,
                }
            }, if !err_done => {
                match line {
                    Ok(Some(text)) => {
                        if !text.trim().is_empty() {
                            last_err_line = text.clone();
                        }
                        if !send_ws_json(&mut ws, &json!({ "type": "log", "stream": "stderr", "line": text })).await {
                            let _ = child.kill().await;
                            return;
                        }
                    }
                    _ => { err_done = true; }
                }
            }
            incoming = ws.recv() => {
                match incoming {
                    Some(Ok(Message::Ping(p))) => {
                        if ws.send(Message::Pong(p)).await.is_err() {
                            let _ = child.kill().await;
                            return;
                        }
                    }
                    Some(Ok(Message::Close(_))) | None | Some(Err(_)) => {
                        let _ = child.kill().await;
                        return;
                    }
                    _ => {}
                }
            }
        }
    }

    match child.wait().await {
        Ok(status) if status.success() => {
            let _ = send_ws_json(
                &mut ws,
                &json!({ "type": "done", "data": { "project": project, "action": action } }),
            )
            .await;
        }
        Ok(status) => {
            let msg = if last_err_line.is_empty() {
                format!(
                    "Compose {action} failed with exit code {}",
                    status.code().unwrap_or(-1)
                )
            } else {
                last_err_line
            };
            let _ = send_ws_json(
                &mut ws,
                &json!({ "type": "error", "code": "bad_gateway", "message": msg }),
            )
            .await;
        }
        Err(e) => {
            let _ = send_ws_json(
                &mut ws,
                &json!({ "type": "error", "code": "bad_gateway", "message": e.to_string() }),
            )
            .await;
        }
    }
}

async fn send_ws_json(ws: &mut WebSocket, val: &Value) -> bool {
    let Ok(text) = serde_json::to_string(val) else {
        return false;
    };
    ws.send(Message::Text(text.into())).await.is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_multiplexed_and_tty_docker_log_frames() {
        let mut buf = Vec::new();
        buf.extend_from_slice(&[1, 0, 0, 0, 0, 0, 0, 6]);
        buf.extend_from_slice(b"hello\n");
        buf.extend_from_slice(&[2, 0, 0, 0, 0, 0, 0, 5]);
        buf.extend_from_slice(b"warn\n");

        let lines = drain_docker_log_frames(&mut buf, LogStreamMode::Multiplexed).unwrap();
        assert_eq!(
            lines,
            vec![
                ("stdout", "hello".to_string()),
                ("stderr", "warn".to_string()),
            ]
        );
        assert!(buf.is_empty());

        // 畸形超长帧必须显式报错，不能永久卡死缓冲
        let mut huge = vec![1, 0, 0, 0, 0x01, 0x00, 0x00, 0x00];
        assert!(drain_docker_log_frames(&mut huge, LogStreamMode::Multiplexed).is_err());

        // TTY 正常换行与超长无换行行均不堆积 OOM
        let mut tty = b"raw line 1\r\npartial".to_vec();
        let tty_lines = drain_docker_log_frames(&mut tty, LogStreamMode::Tty).unwrap();
        assert_eq!(tty_lines, vec![("stdout", "raw line 1".to_string())]);
        assert_eq!(tty, b"partial");

        let mut long_tty = vec![b'x'; MAX_LINE_BYTES + 100];
        let flushed = drain_docker_log_frames(&mut long_tty, LogStreamMode::Tty).unwrap();
        assert_eq!(flushed.len(), 1);
        assert_eq!(flushed[0].1.len(), MAX_LINE_BYTES);
        assert_eq!(long_tty.len(), 100);
    }

    #[test]
    fn detects_compose_only_when_plugin_or_binary_exists() {
        let dir = std::env::temp_dir().join(format!(
            "sight-docker-compose-detect-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let fake_docker = dir.join("docker");
        std::fs::write(&fake_docker, "#!/bin/sh\n").unwrap();
        let missing_plugin = dir.join("no-plugin");

        // 仅有 docker CLI 而无 compose 插件与独立二进制时，必须返回 None
        assert_eq!(
            resolve_compose_command_from(
                &[missing_plugin.to_str().unwrap()],
                fake_docker.to_str().unwrap(),
                &[],
            ),
            None
        );

        // 存在 cli-plugin 时返回 docker compose
        let fake_plugin = dir.join("docker-compose-plugin");
        std::fs::write(&fake_plugin, "#!/bin/sh\n").unwrap();
        assert_eq!(
            resolve_compose_command_from(
                &[fake_plugin.to_str().unwrap()],
                fake_docker.to_str().unwrap(),
                &[],
            ),
            Some(("/usr/bin/docker", vec!["compose"]))
        );

        let _ = std::fs::remove_dir_all(&dir);
    }
}
