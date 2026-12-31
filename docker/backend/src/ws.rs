use crate::docker::DockerClient;
use axum::extract::ws::{Message, WebSocket};
use bytes::Bytes;
use http_body_util::{BodyExt, Full};
use hyper::{Method, Request};
use hyper_util::rt::TokioIo;
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::UnixStream;

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum ExecControlMsg {
    Resize { cols: u16, rows: u16 },
    Ping,
}

/// 实时流式推送容器日志：自动兼容 Docker 8 字节多路复用帧头与 TTY 原始文本流。
pub async fn stream_container_logs(
    mut ws: WebSocket,
    client: DockerClient,
    container_id: String,
    tail: u32,
) {
    let stream = match UnixStream::connect(client.socket_path()).await {
        Ok(s) => s,
        Err(e) => {
            let _ = send_ws_json(
                &mut ws,
                &json!({ "type": "error", "code": "bad_gateway", "message": format!("Docker daemon unreachable: {e}") }),
            )
            .await;
            return;
        }
    };

    let io = TokioIo::new(stream);
    let (mut sender, conn) = match hyper::client::conn::http1::handshake(io).await {
        Ok(pair) => pair,
        Err(e) => {
            let _ = send_ws_json(
                &mut ws,
                &json!({ "type": "error", "code": "bad_gateway", "message": e.to_string() }),
            )
            .await;
            return;
        }
    };
    tokio::spawn(async move {
        let _ = conn.await;
    });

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

    let resp = match sender.send_request(req).await {
        Ok(r) if r.status().is_success() => r,
        Ok(r) => {
            let _ = send_ws_json(
                &mut ws,
                &json!({ "type": "error", "code": "bad_gateway", "message": format!("Docker logs HTTP {}", r.status().as_u16()) }),
            )
            .await;
            return;
        }
        Err(e) => {
            let _ = send_ws_json(
                &mut ws,
                &json!({ "type": "error", "code": "bad_gateway", "message": e.to_string() }),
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
                            pending.extend_from_slice(chunk);
                            for (stream_name, line) in drain_docker_log_frames(&mut pending) {
                                if !send_ws_json(&mut ws, &json!({
                                    "type": "log",
                                    "stream": stream_name,
                                    "line": line,
                                })).await {
                                    return;
                                }
                            }
                        }
                    }
                    Some(Err(_)) | None => break,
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

/// 解析 Docker multiplexed stream（8 字节头：[stream_type, 0, 0, 0, size_be_u32]）或回退为原始 TTY 行流。
pub fn drain_docker_log_frames(buf: &mut Vec<u8>) -> Vec<(&'static str, String)> {
    let mut out = Vec::new();
    while !buf.is_empty() {
        let is_multiplexed =
            buf.len() >= 8 && matches!(buf[0], 1 | 2) && buf[1] == 0 && buf[2] == 0 && buf[3] == 0;
        if is_multiplexed {
            let len = u32::from_be_bytes([buf[4], buf[5], buf[6], buf[7]]) as usize;
            if len > 1024 * 1024 {
                // 防止异常长度卡死，回退按行切分
                break;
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
            continue;
        }

        // TTY 原始流按换行符输出
        if let Some(pos) = buf.iter().position(|&b| b == b'\n') {
            let line = String::from_utf8_lossy(&buf[..pos])
                .trim_end_matches('\r')
                .to_string();
            buf.drain(..=pos);
            out.push(("stdout", line));
        } else {
            break;
        }
    }
    out
}

/// 交互式 `docker exec` PTY 终端桥接：Binary 帧传终端字节流，Text 帧传 resize/ping 控制消息。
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
                &json!({ "type": "error", "code": "bad_gateway", "message": format!("{e:?}") }),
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

    let mut unix = match UnixStream::connect(client.socket_path()).await {
        Ok(s) => s,
        Err(e) => {
            let _ = send_ws_json(
                &mut ws,
                &json!({ "type": "error", "code": "bad_gateway", "message": e.to_string() }),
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
    if unix.write_all(raw_req.as_bytes()).await.is_err() {
        return;
    }

    // 读取 HTTP 101 响应头并保留升级后已读到的首包负载
    let mut header_buf = Vec::with_capacity(512);
    let mut tmp = [0u8; 512];
    let header_end = loop {
        let Ok(n) = unix.read(&mut tmp).await else {
            return;
        };
        if n == 0 {
            return;
        }
        header_buf.extend_from_slice(&tmp[..n]);
        if let Some(pos) = find_header_end(&header_buf) {
            break pos;
        }
        if header_buf.len() > 8192 {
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
                    Ok(0) | Err(_) => {
                        let _ = send_ws_json(&mut ws, &json!({ "type": "exit", "code": 0 })).await;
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
                                    let _ = client
                                        .post_json(&format!("/exec/{exec_id}/resize?h={r}&w={c}"), None)
                                        .await;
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

fn find_header_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n")
}

/// 流式拉取镜像：转发 Docker `POST /images/create?fromImage=...` 的逐行进度 JSON 到 WebSocket。
pub async fn stream_image_pull(mut ws: WebSocket, client: DockerClient, image: String) {
    let stream = match UnixStream::connect(client.socket_path()).await {
        Ok(s) => s,
        Err(e) => {
            let _ = send_ws_json(
                &mut ws,
                &json!({ "type": "error", "code": "bad_gateway", "message": format!("Docker daemon unreachable: {e}") }),
            )
            .await;
            return;
        }
    };

    let io = TokioIo::new(stream);
    let (mut sender, conn) = match hyper::client::conn::http1::handshake(io).await {
        Ok(pair) => pair,
        Err(e) => {
            let _ = send_ws_json(
                &mut ws,
                &json!({ "type": "error", "code": "bad_gateway", "message": e.to_string() }),
            )
            .await;
            return;
        }
    };
    tokio::spawn(async move {
        let _ = conn.await;
    });

    let encoded = percent_encode_query(&image);
    let req = match Request::builder()
        .method(Method::POST)
        .uri(format!("/images/create?fromImage={encoded}"))
        .header("Host", "localhost")
        .body(Full::new(Bytes::new()))
    {
        Ok(r) => r,
        Err(_) => return,
    };

    let resp = match sender.send_request(req).await {
        Ok(r) if r.status().is_success() => r,
        Ok(r) => {
            let _ = send_ws_json(
                &mut ws,
                &json!({ "type": "error", "code": "bad_gateway", "message": format!("Docker pull HTTP {}", r.status().as_u16()) }),
            )
            .await;
            return;
        }
        Err(e) => {
            let _ = send_ws_json(
                &mut ws,
                &json!({ "type": "error", "code": "bad_gateway", "message": e.to_string() }),
            )
            .await;
            return;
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
                            pending.extend_from_slice(chunk);
                            while let Some(pos) = pending.iter().position(|&b| b == b'\n') {
                                let raw = String::from_utf8_lossy(&pending[..pos]).trim().to_string();
                                pending.drain(..=pos);
                                if raw.is_empty() {
                                    continue;
                                }
                                if let Ok(v) = serde_json::from_str::<Value>(&raw) {
                                    if let Some(err_msg) = v.get("error").and_then(Value::as_str) {
                                        let _ = send_ws_json(&mut ws, &json!({
                                            "type": "error",
                                            "code": "bad_gateway",
                                            "message": err_msg
                                        })).await;
                                        return;
                                    }
                                    let status = v.get("status").and_then(Value::as_str).unwrap_or("");
                                    let id = v.get("id").and_then(Value::as_str).unwrap_or("");
                                    let progress = v.get("progress").and_then(Value::as_str).unwrap_or("");
                                    let line = if id.is_empty() {
                                        format!("{status} {progress}").trim().to_string()
                                    } else {
                                        format!("{id}: {status} {progress}").trim().to_string()
                                    };
                                    if !line.is_empty()
                                        && !send_ws_json(&mut ws, &json!({ "type": "log", "line": line })).await
                                    {
                                        return;
                                    }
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
                    None => break,
                }
            }
            incoming = ws.recv() => {
                match incoming {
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

fn percent_encode_query(input: &str) -> String {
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
        // stdout frame: "hello\n"
        buf.extend_from_slice(&[1, 0, 0, 0, 0, 0, 0, 6]);
        buf.extend_from_slice(b"hello\n");
        // stderr frame: "warn\n"
        buf.extend_from_slice(&[2, 0, 0, 0, 0, 0, 0, 5]);
        buf.extend_from_slice(b"warn\n");

        let lines = drain_docker_log_frames(&mut buf);
        assert_eq!(
            lines,
            vec![
                ("stdout", "hello".to_string()),
                ("stderr", "warn".to_string()),
            ]
        );
        assert!(buf.is_empty());

        let mut tty = b"raw line 1\r\npartial".to_vec();
        let tty_lines = drain_docker_log_frames(&mut tty);
        assert_eq!(tty_lines, vec![("stdout", "raw line 1".to_string())]);
        assert_eq!(tty, b"partial");
    }
}
