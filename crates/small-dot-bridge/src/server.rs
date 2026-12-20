use crate::model::{AgentActivityPayload, Alert, DotStatus, QueueState, WebhookAlertPayload};
use crate::state::{AlertStore, BridgeEvent, DEFAULT_AUTO_COLLAPSE_SECS};
use axum::extract::rejection::JsonRejection;
use axum::extract::State;
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde_json::{json, Value};
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::time::Duration;
use tokio::net::TcpListener;
use tokio::sync::{broadcast, oneshot};
use tokio::task::JoinHandle;

pub const DEFAULT_BIND_ADDR: &str = "127.0.0.1:19420";

#[derive(Debug, Clone)]
pub struct BridgeConfig {
    pub bind_addr: SocketAddr,
    pub auto_collapse_duration: Duration,
}

impl Default for BridgeConfig {
    fn default() -> Self {
        Self {
            bind_addr: SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 19420),
            auto_collapse_duration: Duration::from_secs(DEFAULT_AUTO_COLLAPSE_SECS),
        }
    }
}

impl BridgeConfig {
    pub fn ephemeral() -> Self {
        Self {
            bind_addr: SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 0),
            auto_collapse_duration: Duration::from_secs(DEFAULT_AUTO_COLLAPSE_SECS),
        }
    }

    pub fn with_auto_collapse(mut self, duration: Duration) -> Self {
        self.auto_collapse_duration = duration;
        self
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

    pub async fn queue_state(&self) -> QueueState {
        self.store.state().await
    }

    pub async fn dismiss_alert(&self, alert_id: &str) -> bool {
        self.store.dismiss(alert_id).await
    }

    pub async fn expand_card(&self) -> bool {
        self.store.expand_card().await
    }

    pub async fn collapse_card(&self) -> bool {
        self.store.collapse_card().await
    }

    pub async fn set_agent_activity(&self, source_id: String, working: bool) -> DotStatus {
        self.store.set_agent_activity(source_id, working).await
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
    let store = AlertStore::with_auto_collapse(64, config.auto_collapse_duration);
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
        .route("/state", get(state_handler))
        .route("/alerts", post(post_alert_handler))
        .route("/activity", post(post_activity_handler))
        .with_state(store)
}

async fn health_handler() -> Json<Value> {
    Json(json!({ "status": "ok" }))
}

async fn state_handler(State(store): State<AlertStore>) -> Json<QueueState> {
    Json(store.state().await)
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

async fn post_activity_handler(
    State(store): State<AlertStore>,
    payload: Result<Json<AgentActivityPayload>, JsonRejection>,
) -> (StatusCode, Json<Value>) {
    let Json(activity) = match payload {
        Ok(parsed) => parsed,
        Err(err) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(json!({ "error": format!("invalid activity payload: {err}") })),
            );
        }
    };

    if activity.source_id.trim().is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(json!({ "error": "sourceId must not be empty" })),
        );
    }

    let status = store
        .set_agent_activity(activity.source_id, activity.working)
        .await;
    (StatusCode::OK, Json(json!({ "dotStatus": status })))
}
