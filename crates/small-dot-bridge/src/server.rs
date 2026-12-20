use crate::model::{Alert, WebhookAlertPayload};
use crate::state::{AlertStore, BridgeEvent};
use axum::extract::rejection::JsonRejection;
use axum::extract::State;
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde_json::{json, Value};
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use tokio::net::TcpListener;
use tokio::sync::{broadcast, oneshot};
use tokio::task::JoinHandle;

pub const DEFAULT_BIND_ADDR: &str = "127.0.0.1:19420";

#[derive(Debug, Clone)]
pub struct BridgeConfig {
    pub bind_addr: SocketAddr,
}

impl Default for BridgeConfig {
    fn default() -> Self {
        Self {
            bind_addr: SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 19420),
        }
    }
}

impl BridgeConfig {
    pub fn ephemeral() -> Self {
        Self {
            bind_addr: SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 0),
        }
    }
}

pub struct BridgeHandle {
    addr: SocketAddr,
    store: AlertStore,
    shutdown_tx: Option<oneshot::Sender<()>>,
    server_task: JoinHandle<()>,
}

impl BridgeHandle {
    pub fn addr(&self) -> SocketAddr {
        self.addr
    }

    pub fn subscribe(&self) -> broadcast::Receiver<BridgeEvent> {
        self.store.subscribe()
    }

    pub async fn active_alerts(&self) -> Vec<Alert> {
        self.store.list().await
    }

    pub async fn dismiss_alert(&self, alert_id: &str) -> bool {
        self.store.dismiss(alert_id).await
    }

    pub async fn shutdown(mut self) {
        if let Some(tx) = self.shutdown_tx.take() {
            let _ = tx.send(());
        }
        let _ = self.server_task.await;
    }
}

pub async fn start_bridge(config: BridgeConfig) -> std::io::Result<BridgeHandle> {
    let listener = TcpListener::bind(config.bind_addr).await?;
    let addr = listener.local_addr()?;
    let store = AlertStore::new(64);
    let router = build_router(store.clone());

    let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();
    let server_task = tokio::spawn(async move {
        let server = axum::serve(listener, router).with_graceful_shutdown(async move {
            let _ = shutdown_rx.await;
        });
        let _ = server.await;
    });

    Ok(BridgeHandle {
        addr,
        store,
        shutdown_tx: Some(shutdown_tx),
        server_task,
    })
}

fn build_router(store: AlertStore) -> Router {
    Router::new()
        .route("/health", get(health_handler))
        .route("/alerts", post(post_alert_handler))
        .with_state(store)
}

async fn health_handler() -> Json<Value> {
    Json(json!({ "status": "ok" }))
}

async fn post_alert_handler(
    State(store): State<AlertStore>,
    payload: Result<Json<WebhookAlertPayload>, JsonRejection>,
) -> (StatusCode, Json<Value>) {
    let Json(webhook_payload) = match payload {
        Ok(parsed) => parsed,
        Err(err) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": format!("invalid alert payload: {err}") })),
            );
        }
    };

    match webhook_payload.into_alert() {
        Ok(alert) => {
            let created = store.push(alert).await;
            (StatusCode::CREATED, Json(json!(created)))
        }
        Err(reason) => (StatusCode::BAD_REQUEST, Json(json!({ "error": reason }))),
    }
}
