use crate::model::{
    AgentActivityPayload, Alert, DotStatus, QueueState, Reply, WebhookAlertPayload, WorkingStatus,
    WsEnvelope,
};
use crate::state::{AlertStore, BridgeEvent, DEFAULT_AUTO_COLLAPSE_SECS};
use axum::extract::rejection::JsonRejection;
use axum::extract::ws::{Message as WsMessage, WebSocket, WebSocketUpgrade};
use axum::extract::State;
use axum::http::StatusCode;
use axum::response::IntoResponse;
use axum::routing::{get, post};
use axum::{Json, Router};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::time::Duration;
use tokio::net::TcpListener;
use tokio::sync::{broadcast, oneshot};
use tokio::task::JoinHandle;

pub const DEFAULT_BIND_ADDR: &str = "127.0.0.1:19420";
pub const DEFAULT_REPLY_ACK_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Debug, Clone)]
pub struct BridgeConfig {
    pub bind_addr: SocketAddr,
    pub auto_collapse_duration: Duration,
    pub reply_ack_timeout: Duration,
}

impl Default for BridgeConfig {
    fn default() -> Self {
        Self {
            bind_addr: SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 19420),
            auto_collapse_duration: Duration::from_secs(DEFAULT_AUTO_COLLAPSE_SECS),
            reply_ack_timeout: DEFAULT_REPLY_ACK_TIMEOUT,
        }
    }
}

impl BridgeConfig {
    pub fn ephemeral() -> Self {
        Self {
            bind_addr: SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 0),
            auto_collapse_duration: Duration::from_secs(DEFAULT_AUTO_COLLAPSE_SECS),
            reply_ack_timeout: DEFAULT_REPLY_ACK_TIMEOUT,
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
    reply_ack_timeout: Duration,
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

    pub async fn working_status(&self) -> WorkingStatus {
        self.store.working_status().await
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

    pub async fn submit_reply(&self, reply: Reply) -> Result<(), String> {
        self.store.submit_reply(reply, self.reply_ack_timeout).await
    }

    pub async fn jump_to_alert(&self, alert_id: &str) -> Result<(), String> {
        self.store.jump_to_alert(alert_id).await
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
        reply_ack_timeout: config.reply_ack_timeout,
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
        .route("/ws", get(ws_handler))
        .with_state(store)
}

async fn health_handler() -> Json<Value> {
    Json(json!({ "status": "ok" }))
}

async fn state_handler(State(store): State<AlertStore>) -> Json<QueueState> {
    Json(store.state().await)
}

async fn ws_handler(
    ws: WebSocketUpgrade,
    State(store): State<AlertStore>,
) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_ws_connection(socket, store))
}

async fn handle_ws_connection(socket: WebSocket, store: AlertStore) {
    let (session_id, mut outbound_rx) = store.register_session().await;
    let (mut ws_tx, mut ws_rx) = socket.split();

    let writer_task = tokio::spawn(async move {
        while let Some(envelope) = outbound_rx.recv().await {
            if let Ok(payload) = serde_json::to_string(&envelope) {
                if ws_tx.send(WsMessage::Text(payload.into())).await.is_err() {
                    break;
                }
            }
        }
    });

    while let Some(Ok(message)) = ws_rx.next().await {
        match message {
            WsMessage::Text(text) => {
                let Ok(envelope) = serde_json::from_str::<WsEnvelope>(text.as_str()) else {
                    continue;
                };
                match envelope {
                    WsEnvelope::AlertCreated { alert } => {
                        if let Ok(valid_alert) = alert.validate_and_normalize() {
                            store.push_from_session(session_id, valid_alert).await;
                        }
                    }
                    WsEnvelope::AgentActivity {
                        source_id,
                        working,
                        ..
                    } => {
                        store
                            .set_session_agent_activity(session_id, source_id, working)
                            .await;
                    }
                    WsEnvelope::Ping { ts } => {
                        let _ = store
                            .send_to_session(session_id, WsEnvelope::Pong { ts })
                            .await;
                    }
                    WsEnvelope::ReplyAck {
                        alert_id,
                        ok,
                        error,
                    } => {
                        store.complete_reply_ack(&alert_id, ok, error).await;
                    }
                    WsEnvelope::ReplySend { .. }
                    | WsEnvelope::JumpRequest { .. }
                    | WsEnvelope::Pong { .. } => {}
                }
            }
            WsMessage::Close(_) => break,
            _ => {}
        }
    }

    writer_task.abort();
    store.unregister_session(session_id).await;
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
