use crate::model::{
    AgentActivityPayload, Alert, DotStatus, QueueState, Reply, SuppressionState,
    WebhookAlertPayload, WorkingStatus, WsEnvelope,
};
use crate::settings::{
    generate_bearer_token, BridgeSettings, BridgeSettingsUpdate, SettingsStore, DEFAULT_BIND_PORT,
};
use crate::state::{AlertStore, BridgeEvent, DEFAULT_AUTO_COLLAPSE_SECS};
use axum::body::Body;
use axum::extract::rejection::JsonRejection;
use axum::extract::ws::{Message as WsMessage, WebSocket, WebSocketUpgrade};
use axum::extract::{ConnectInfo, State};
use axum::http::{header, Method, Request, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::Arc;
use std::time::Duration;
use tokio::net::TcpListener;
use tokio::sync::{broadcast, oneshot, RwLock};
use tokio::task::JoinHandle;

pub const DEFAULT_BIND_ADDR: &str = "127.0.0.1:19420";
pub const DEFAULT_REPLY_ACK_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Debug, Clone)]
pub struct BridgeConfig {
    pub bind_addr: SocketAddr,
    pub auto_collapse_duration: Duration,
    pub reply_ack_timeout: Duration,
    pub settings: BridgeSettings,
    pub settings_store: Option<SettingsStore>,
}

impl Default for BridgeConfig {
    fn default() -> Self {
        Self {
            bind_addr: SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), DEFAULT_BIND_PORT),
            auto_collapse_duration: Duration::from_secs(DEFAULT_AUTO_COLLAPSE_SECS),
            reply_ack_timeout: DEFAULT_REPLY_ACK_TIMEOUT,
            settings: BridgeSettings::generate_default(),
            settings_store: None,
        }
    }
}

impl BridgeConfig {
    pub fn ephemeral() -> Self {
        Self {
            bind_addr: SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 0),
            auto_collapse_duration: Duration::from_secs(DEFAULT_AUTO_COLLAPSE_SECS),
            reply_ack_timeout: DEFAULT_REPLY_ACK_TIMEOUT,
            settings: BridgeSettings::generate_default(),
            settings_store: None,
        }
    }

    pub fn from_settings(
        settings: BridgeSettings,
        settings_store: Option<SettingsStore>,
    ) -> Result<Self, String> {
        let bind_addr = settings.socket_addr()?;
        Ok(Self {
            bind_addr,
            auto_collapse_duration: Duration::from_secs(DEFAULT_AUTO_COLLAPSE_SECS),
            reply_ack_timeout: DEFAULT_REPLY_ACK_TIMEOUT,
            settings,
            settings_store,
        })
    }

    pub fn with_auto_collapse(mut self, duration: Duration) -> Self {
        self.auto_collapse_duration = duration;
        self
    }

    pub fn with_settings(mut self, settings: BridgeSettings) -> Self {
        self.settings = settings;
        self
    }

    pub fn with_settings_store(mut self, store: SettingsStore) -> Self {
        self.settings_store = Some(store);
        self
    }
}

#[derive(Clone)]
struct RouterState {
    store: AlertStore,
    settings: Arc<RwLock<BridgeSettings>>,
}

pub struct BridgeHandle {
    addr: SocketAddr,
    router_state: RouterState,
    settings_store: Option<SettingsStore>,
    reply_ack_timeout: Duration,
    shutdown_tx: Option<oneshot::Sender<()>>,
    server_task: JoinHandle<()>,
}

impl BridgeHandle {
    pub fn addr(&self) -> SocketAddr {
        self.addr
    }

    pub fn router(&self) -> Router {
        build_router(self.router_state.clone())
    }

    pub fn subscribe(&self) -> broadcast::Receiver<BridgeEvent> {
        self.router_state.store.subscribe()
    }

    pub async fn settings(&self) -> BridgeSettings {
        self.router_state.settings.read().await.clone()
    }

    pub async fn bearer_token(&self) -> String {
        self.router_state.settings.read().await.bearer_token.clone()
    }

    pub async fn update_settings(
        &self,
        update: BridgeSettingsUpdate,
    ) -> Result<BridgeSettings, String> {
        let normalized = update.validate_and_normalize()?;
        let mut guard = self.router_state.settings.write().await;
        let previous = guard.clone();

        guard.bind_host = normalized.bind_host;
        guard.port = normalized.port;
        guard.allow_unauthenticated_localhost = normalized.allow_unauthenticated_localhost;

        if let Some(store) = &self.settings_store {
            if let Err(err) = store.save(&guard) {
                *guard = previous;
                return Err(format!("failed to persist settings: {err}"));
            }
        }

        Ok(guard.clone())
    }

    pub async fn rotate_bearer_token(&self) -> Result<BridgeSettings, String> {
        let mut guard = self.router_state.settings.write().await;
        let previous = guard.clone();

        let mut next_token = generate_bearer_token();
        if next_token == guard.bearer_token {
            next_token = generate_bearer_token();
        }
        guard.bearer_token = next_token;

        if let Some(store) = &self.settings_store {
            if let Err(err) = store.save(&guard) {
                *guard = previous;
                return Err(format!("failed to persist rotated bearer token: {err}"));
            }
        }

        Ok(guard.clone())
    }

    pub async fn active_alerts(&self) -> Vec<Alert> {
        self.router_state.store.list().await
    }

    pub async fn queue_state(&self) -> QueueState {
        self.router_state.store.state().await
    }

    pub async fn working_status(&self) -> WorkingStatus {
        self.router_state.store.working_status().await
    }

    pub async fn dismiss_alert(&self, alert_id: &str) -> bool {
        self.router_state.store.dismiss(alert_id).await
    }

    pub async fn expand_card(&self) -> bool {
        self.router_state.store.expand_card().await
    }

    pub async fn collapse_card(&self) -> bool {
        self.router_state.store.collapse_card().await
    }

    pub async fn set_agent_activity(&self, source_id: String, working: bool) -> DotStatus {
        self.router_state
            .store
            .set_agent_activity(source_id, working)
            .await
    }

    pub async fn submit_reply(&self, reply: Reply) -> Result<(), String> {
        self.router_state
            .store
            .submit_reply(reply, self.reply_ack_timeout)
            .await
    }

    pub async fn jump_to_alert(&self, alert_id: &str) -> Result<(), String> {
        self.router_state.store.jump_to_alert(alert_id).await
    }

    pub async fn suppression_state(&self) -> SuppressionState {
        self.router_state.store.suppression_state().await
    }

    pub async fn set_dnd_enabled(&self, enabled: bool) -> SuppressionState {
        self.router_state.store.set_dnd_enabled(enabled).await
    }

    pub async fn set_fullscreen_active(&self, active: bool) -> SuppressionState {
        self.router_state.store.set_fullscreen_active(active).await
    }

    pub async fn set_chime_muted(&self, muted: bool) -> Result<SuppressionState, String> {
        {
            let mut guard = self.router_state.settings.write().await;
            let previous = guard.clone();
            guard.chime_muted = muted;

            if let Some(store) = &self.settings_store {
                if let Err(err) = store.save(&guard) {
                    *guard = previous;
                    return Err(format!("failed to persist chime mute setting: {err}"));
                }
            }
        }

        Ok(self.router_state.store.set_chime_muted(muted).await)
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
    let store = AlertStore::with_options(
        64,
        config.auto_collapse_duration,
        config.settings.chime_muted,
    );
    let router_state = RouterState {
        store,
        settings: Arc::new(RwLock::new(config.settings)),
    };
    let router = build_router(router_state.clone());

    let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();
    let server_task = tokio::spawn(async move {
        let server = axum::serve(
            listener,
            router.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .with_graceful_shutdown(async move {
            let _ = shutdown_rx.await;
        });
        let _ = server.await;
    });

    Ok(BridgeHandle {
        addr,
        router_state,
        settings_store: config.settings_store,
        reply_ack_timeout: config.reply_ack_timeout,
        shutdown_tx: Some(shutdown_tx),
        server_task,
    })
}

fn build_router(state: RouterState) -> Router {
    Router::new()
        .route("/health", get(health_handler))
        .route("/state", get(state_handler))
        .route("/alerts", post(post_alert_handler))
        .route("/activity", post(post_activity_handler))
        .route("/ws", get(ws_handler))
        .layer(middleware::from_fn_with_state(state.clone(), auth_middleware))
        .with_state(state)
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn extract_bearer_token(req: &Request<Body>) -> Option<&str> {
    let raw = req.headers().get(header::AUTHORIZATION)?.to_str().ok()?;
    let (scheme, token) = raw.trim().split_once(' ')?;
    if !scheme.eq_ignore_ascii_case("bearer") {
        return None;
    }
    let token = token.trim();
    if token.is_empty() {
        return None;
    }
    Some(token)
}

async fn auth_middleware(
    State(state): State<RouterState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    req: Request<Body>,
    next: Next,
) -> Response {
    let settings = state.settings.read().await;
    let authorized = extract_bearer_token(&req)
        .map(|provided| {
            !settings.bearer_token.is_empty()
                && constant_time_eq(provided.as_bytes(), settings.bearer_token.as_bytes())
        })
        .unwrap_or(false);

    if authorized {
        drop(settings);
        return next.run(req).await;
    }

    let allow_unauth_localhost_webhook = peer.ip().is_loopback()
        && settings.allow_unauthenticated_localhost
        && req.method() == Method::POST
        && req.uri().path() == "/alerts";

    drop(settings);

    if allow_unauth_localhost_webhook {
        return next.run(req).await;
    }

    (
        StatusCode::UNAUTHORIZED,
        [(header::WWW_AUTHENTICATE, "Bearer")],
        Json(json!({ "error": "unauthorized" })),
    )
        .into_response()
}

async fn health_handler() -> Json<Value> {
    Json(json!({ "status": "ok" }))
}

async fn state_handler(State(state): State<RouterState>) -> Json<QueueState> {
    Json(state.store.state().await)
}

async fn ws_handler(
    ws: WebSocketUpgrade,
    State(state): State<RouterState>,
) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_ws_connection(socket, state.store))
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
    State(state): State<RouterState>,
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
            let created = state.store.push(alert).await;
            (StatusCode::CREATED, Json(json!(created)))
        }
        Err(reason) => (StatusCode::BAD_REQUEST, Json(json!({ "error": reason }))),
    }
}

async fn post_activity_handler(
    State(state): State<RouterState>,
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

    let status = state
        .store
        .set_agent_activity(activity.source_id, activity.working)
        .await;
    (StatusCode::OK, Json(json!({ "dotStatus": status })))
}
