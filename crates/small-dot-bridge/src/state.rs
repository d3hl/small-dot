use crate::model::{Alert, Reply, WorkingStatus, WsEnvelope};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{broadcast, mpsc, oneshot, RwLock};
use uuid::Uuid;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum BridgeEvent {
    AlertCreated(Alert),
    AlertDismissed { alert_id: String },
    WorkingStatusChanged(WorkingStatus),
}

struct SessionState {
    sessions: HashMap<Uuid, mpsc::UnboundedSender<WsEnvelope>>,
    alert_sessions: HashMap<String, Uuid>,
    pending_replies: HashMap<String, (Uuid, oneshot::Sender<Result<(), String>>)>,
    working_by_session: HashMap<Uuid, BTreeSet<String>>,
    last_working_status: WorkingStatus,
}

impl SessionState {
    fn new() -> Self {
        Self {
            sessions: HashMap::new(),
            alert_sessions: HashMap::new(),
            pending_replies: HashMap::new(),
            working_by_session: HashMap::new(),
            last_working_status: WorkingStatus {
                working: false,
                working_source_ids: Vec::new(),
            },
        }
    }

    fn compute_working_status(&self) -> WorkingStatus {
        let mut ids = BTreeSet::new();
        for set in self.working_by_session.values() {
            for id in set {
                ids.insert(id.clone());
            }
        }
        let working_source_ids: Vec<String> = ids.into_iter().collect();
        WorkingStatus {
            working: !working_source_ids.is_empty(),
            working_source_ids,
        }
    }
}

#[derive(Clone)]
pub struct AlertStore {
    alerts: Arc<RwLock<Vec<Alert>>>,
    sessions: Arc<RwLock<SessionState>>,
    events: broadcast::Sender<BridgeEvent>,
}

impl AlertStore {
    pub fn new(channel_capacity: usize) -> Self {
        let (events, _) = broadcast::channel(channel_capacity);
        Self {
            alerts: Arc::new(RwLock::new(Vec::new())),
            sessions: Arc::new(RwLock::new(SessionState::new())),
            events,
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<BridgeEvent> {
        self.events.subscribe()
    }

    pub async fn register_session(&self) -> (Uuid, mpsc::UnboundedReceiver<WsEnvelope>) {
        let session_id = Uuid::new_v4();
        let (tx, rx) = mpsc::unbounded_channel();
        let mut state = self.sessions.write().await;
        state.sessions.insert(session_id, tx);
        (session_id, rx)
    }

    pub async fn unregister_session(&self, session_id: Uuid) {
        let mut state = self.sessions.write().await;
        state.sessions.remove(&session_id);
        state.working_by_session.remove(&session_id);

        let disconnected_alert_ids: Vec<String> = state
            .pending_replies
            .iter()
            .filter_map(|(alert_id, (owner, _))| {
                if *owner == session_id {
                    Some(alert_id.clone())
                } else {
                    None
                }
            })
            .collect();
        for alert_id in disconnected_alert_ids {
            if let Some((_, tx)) = state.pending_replies.remove(&alert_id) {
                let _ = tx.send(Err(
                    "Source disconnected before acknowledging reply".to_string(),
                ));
            }
        }

        let next_status = state.compute_working_status();
        if next_status != state.last_working_status {
            state.last_working_status = next_status.clone();
            let _ = self
                .events
                .send(BridgeEvent::WorkingStatusChanged(next_status));
        }
    }

    pub async fn complete_reply_ack(&self, alert_id: &str, ok: bool, error: Option<String>) {
        let waiter = {
            let mut state = self.sessions.write().await;
            state.pending_replies.remove(alert_id)
        };
        if let Some((_, tx)) = waiter {
            let result = if ok {
                Ok(())
            } else {
                Err(error.unwrap_or_else(|| "Source rejected reply".to_string()))
            };
            let _ = tx.send(result);
        }
    }

    pub async fn submit_reply(&self, mut reply: Reply, ack_timeout: Duration) -> Result<(), String> {
        reply.text = reply.text.trim().to_string();
        if reply.text.is_empty() {
            return Err("Reply text must not be empty".to_string());
        }

        let alert_exists = {
            let alerts = self.alerts.read().await;
            alerts.iter().any(|a| a.id == reply.alert_id)
        };
        if !alert_exists {
            return Err("Alert not found".to_string());
        }

        let (ack_tx, ack_rx) = oneshot::channel();
        let alert_id = reply.alert_id.clone();

        {
            let mut state = self.sessions.write().await;
            let Some(&session_id) = state.alert_sessions.get(&alert_id) else {
                return Err("Source is disconnected".to_string());
            };
            let Some(tx) = state.sessions.get(&session_id).cloned() else {
                return Err("Source is disconnected".to_string());
            };
            if state.pending_replies.contains_key(&alert_id) {
                return Err("A reply for this Alert is already in flight".to_string());
            }
            if tx.send(WsEnvelope::ReplySend { reply }).is_err() {
                return Err("Source is disconnected".to_string());
            }
            state
                .pending_replies
                .insert(alert_id.clone(), (session_id, ack_tx));
        }

        match tokio::time::timeout(ack_timeout, ack_rx).await {
            Ok(Ok(Ok(()))) => {
                self.dismiss(&alert_id).await;
                Ok(())
            }
            Ok(Ok(Err(err))) => Err(err),
            Ok(Err(_)) => Err("Source disconnected before acknowledging reply".to_string()),
            Err(_) => {
                let mut state = self.sessions.write().await;
                state.pending_replies.remove(&alert_id);
                Err("Timed out waiting for Source acknowledgement".to_string())
            }
        }
    }

    pub async fn jump_to_alert(&self, alert_id: &str) -> Result<(), String> {
        let alert = {
            let alerts = self.alerts.read().await;
            alerts.iter().find(|a| a.id == alert_id).cloned()
        }
        .ok_or_else(|| "Alert not found".to_string())?;

        let state = self.sessions.read().await;
        let Some(&session_id) = state.alert_sessions.get(alert_id) else {
            return Err("Source is disconnected".to_string());
        };
        let Some(tx) = state.sessions.get(&session_id) else {
            return Err("Source is disconnected".to_string());
        };

        tx.send(WsEnvelope::JumpRequest {
            alert_id: alert.id,
            source: alert.source,
        })
        .map_err(|_| "Source is disconnected".to_string())
    }

    pub async fn send_to_session(&self, session_id: Uuid, envelope: WsEnvelope) -> bool {
        let state = self.sessions.read().await;
        match state.sessions.get(&session_id) {
            Some(tx) => tx.send(envelope).is_ok(),
            None => false,
        }
    }

    pub async fn push(&self, alert: Alert) -> Alert {
        let mut alerts = self.alerts.write().await;
        alerts.retain(|existing| existing.id != alert.id);
        alerts.insert(0, alert.clone());
        let _ = self.events.send(BridgeEvent::AlertCreated(alert.clone()));
        alert
    }

    pub async fn push_from_session(&self, session_id: Uuid, alert: Alert) -> Alert {
        {
            let mut state = self.sessions.write().await;
            state.alert_sessions.insert(alert.id.clone(), session_id);
        }
        self.push(alert).await
    }

    pub async fn set_agent_activity(&self, session_id: Uuid, source_id: String, working: bool) {
        let trimmed = source_id.trim().to_string();
        if trimmed.is_empty() {
            return;
        }
        let mut state = self.sessions.write().await;
        if working {
            state
                .working_by_session
                .entry(session_id)
                .or_default()
                .insert(trimmed);
        } else if let Some(set) = state.working_by_session.get_mut(&session_id) {
            set.remove(&trimmed);
            if set.is_empty() {
                state.working_by_session.remove(&session_id);
            }
        }

        let next_status = state.compute_working_status();
        if next_status != state.last_working_status {
            state.last_working_status = next_status.clone();
            let _ = self
                .events
                .send(BridgeEvent::WorkingStatusChanged(next_status));
        }
    }

    pub async fn working_status(&self) -> WorkingStatus {
        self.sessions.read().await.last_working_status.clone()
    }

    pub async fn list(&self) -> Vec<Alert> {
        self.alerts.read().await.clone()
    }

    pub async fn dismiss(&self, alert_id: &str) -> bool {
        let mut alerts = self.alerts.write().await;
        let before = alerts.len();
        alerts.retain(|alert| alert.id != alert_id);
        let removed = alerts.len() < before;
        drop(alerts);

        if removed {
            let mut state = self.sessions.write().await;
            state.alert_sessions.remove(alert_id);
            let _ = self.events.send(BridgeEvent::AlertDismissed {
                alert_id: alert_id.to_string(),
            });
        }
        removed
    }
}
