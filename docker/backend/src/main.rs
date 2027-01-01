mod docker;
mod routes;
mod store;
mod ws;

use std::env;
use std::os::fd::FromRawFd;
use std::os::unix::net::UnixListener as StdUnixListener;
use std::path::PathBuf;
use std::sync::Arc;
use tokio::net::UnixListener;
use tokio::signal::unix::{signal, SignalKind};

const DEFAULT_DOCKER_SOCKET: &str = "/var/run/docker.sock";

fn take_activated_listener() -> Result<UnixListener, String> {
    let fds = env::var("LISTEN_FDS")
        .ok()
        .and_then(|v| v.parse::<u32>().ok())
        .unwrap_or(0);
    if fds != 1 {
        return Err(format!(
            "sight-docker requires systemd/Sight socket activation (LISTEN_FDS=1, got {fds})"
        ));
    }

    // Socket Activation 约定第一个继承的监听套接字固定为 fd 3
    let std_listener = unsafe { StdUnixListener::from_raw_fd(3) };
    std_listener
        .set_nonblocking(true)
        .map_err(|e| format!("failed to set nonblocking on fd 3: {e}"))?;
    UnixListener::from_std(std_listener)
        .map_err(|e| format!("failed to adopt fd 3 as tokio UnixListener: {e}"))
}

async fn shutdown_signal() {
    let mut sigterm = signal(SignalKind::terminate()).ok();
    let mut sigint = signal(SignalKind::interrupt()).ok();
    tokio::select! {
        _ = async {
            if let Some(ref mut s) = sigterm {
                s.recv().await;
            } else {
                std::future::pending::<()>().await;
            }
        } => {}
        _ = async {
            if let Some(ref mut s) = sigint {
                s.recv().await;
            } else {
                std::future::pending::<()>().await;
            }
        } => {}
    }
}

fn main() {
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .thread_stack_size(512 * 1024)
        .enable_all()
        .build()
        .expect("tokio runtime");

    rt.block_on(async move {
        let listener = match take_activated_listener() {
            Ok(l) => l,
            Err(msg) => {
                eprintln!("{msg}");
                std::process::exit(2);
            }
        };

        let docker_sock = env::var("SIGHT_DOCKER_SOCKET")
            .map(PathBuf::from)
            .unwrap_or_else(|_| PathBuf::from(DEFAULT_DOCKER_SOCKET));

        let state = Arc::new(routes::DockerState::new(docker_sock));
        let app = routes::build_router(state);

        if let Err(err) = axum::serve(listener, app)
            .with_graceful_shutdown(shutdown_signal())
            .await
        {
            eprintln!("sight-docker server error: {err}");
            std::process::exit(1);
        }
    });
}
