use crate::model::{
    Alert, AlertKind, DotStatus, QueueState, Reply, SuppressionState, WorkingStatus, WsEnvelope,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{broadcast, mpsc, oneshot, Mutex};
use tokio::task::JoinHandle;
use uuid::Uuid;

pub const DEFAULT_AUTO_COLLAPSE_SECS: u64 = 8;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum BridgeEvent {
    AlertCreated(Alert),
    AlertDismissed {
        alert_id: String,
    },
    CardExpanded,
    CardCollapsed,
    DotStatusChanged {
        status: DotStatus,
        unread_count: usize,
        working_count: usize,
    },
    WorkingStatusChanged(WorkingStatus),
    ChimeRequested {
        kind: AlertKind,
    },
    SuppressionChanged(SuppressionState),
}

struct StoreInner {
    alerts: Vec<Alert>,
    expanded: bool,
    dnd_enabled: bool,
    fullscreen_active: bool,
    chime_muted: bool,
    http_working_sources: BTreeSet<String>,
    auto_collapse_duration: Duration,
    timer_generation: u64,
    collapse_timer: Option<JoinHandle<()>>,
    sessions: HashMap<Uuid, mpsc::UnboundedSender<WsEnvelope>>,
    alert_sessions: HashMap<String, Uuid>,
    pending_replies: HashMap<String, (Uuid, oneshot::Sender<Result<(), String>>)>,
    working_by_session: HashMap<Uuid, BTreeSet<String>>,
    last_working_status: WorkingStatus,
}

impl StoreInner {
    fn compute_working_status(&self) -> WorkingStatus {
        let mut ids = self.http_working_sources.clone();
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

    fn working_count(&self) -> usize {
        self.compute_working_status().working_source_ids.len()
    }

    fn compute_dot_status(&self) -> DotStatus {
        if !self.alerts.is_empty() {
            DotStatus::UnreadAlert
        } else if self.working_count() > 0 {
            DotStatus::Working
        } else {
            DotStatus::Idle
        }
    }

    fn has_sticky_alert(&self) -> bool {
        self.alerts.iter().any(|alert| alert.kind.is_sticky())
    }

    fn cancel_collapse_timer(&mut self) {
        self.timer_generation = self.timer_generation.wrapping_add(1);
        if let Some(handle) = self.collapse_timer.take() {
            handle.abort();
        }
    }

    fn is_suppressed(&self) -> bool {
        self.dnd_enabled || self.fullscreen_active
    }

    fn suppression_state(&self) -> SuppressionState {
        SuppressionState::new(self.dnd_enabled, self.fullscreen_active, self.chime_muted)
    }

    fn snapshot(&self) -> QueueState {
        QueueState {
            alerts: self.alerts.clone(),
            expanded: self.expanded,
            dot_status: self.compute_dot_status(),
            working_count: self.working_count(),
            suppression: self.suppression_state(),
        }
    }

    fn status_tuple(&self) -> (DotStatus, usize, usize) {
        (
            self.compute_dot_status(),
            self.alerts.len(),
            self.working_count(),
        )
    }
}

#[derive(Clone)]
pub struct AlertStore {
    inner: Arc<Mutex<StoreInner>>,
    events: broadcast::Sender<BridgeEvent>,
}

impl AlertStore {
    pub fn new(channel_capacity: usize) -> Self {
        Self::with_auto_collapse(
            channel_capacity,
            Duration::from_secs(DEFAULT_AUTO_COLLAPSE_SECS),
        )
    }

    pub fn with_auto_collapse(channel_capacity: usize, auto_collapse_duration: Duration) -> Self {
        Self::with_options(channel_capacity, auto_collapse_duration, false)
    }

    pub fn with_options(
        channel_capacity: usize,
        auto_collapse_duration: Duration,
        chime_muted: bool,
    ) -> Self {
        let (events, _) = broadcast::channel(channel_capacity);
        Self {
            inner: Arc::new(Mutex::new(StoreInner {
                alerts: Vec::new(),
                expanded: false,
                dnd_enabled: false,
                fullscreen_active: false,
                chime_muted,
                http_working_sources: BTreeSet::new(),
                auto_collapse_duration,
                timer_generation: 0,
                collapse_timer: None,
                sessions: HashMap::new(),
                alert_sessions: HashMap::new(),
                pending_replies: HashMap::new(),
                working_by_session: HashMap::new(),
                last_working_status: WorkingStatus {
                    working: false,
                    working_source_ids: Vec::new(),
                },
            })),
            events,
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<BridgeEvent> {
        self.events.subscribe()
    }

    pub async fn register_session(&self) -> (Uuid, mpsc::UnboundedReceiver<WsEnvelope>) {
        let session_id = Uuid::new_v4();
        let (tx, rx) = mpsc::unbounded_channel();
        let mut inner = self.inner.lock().await;
        inner.sessions.insert(session_id, tx);
        (session_id, rx)
    }

    pub async fn unregister_session(&self, session_id: Uuid) {
        let mut inner = self.inner.lock().await;
        let prev_status = inner.status_tuple();

        inner.sessions.remove(&session_id);
        inner.working_by_session.remove(&session_id);

        let disconnected_alert_ids: Vec<String> = inner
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
            if let Some((_, tx)) = inner.pending_replies.remove(&alert_id) {
                let _ = tx.send(Err(
                    "Source disconnected before acknowledging reply".to_string()
                ));
            }
        }

        self.emit_working_status_if_changed(&mut inner);
        self.emit_status_if_changed(&inner, prev_status);
    }

    pub async fn complete_reply_ack(&self, alert_id: &str, ok: bool, error: Option<String>) {
        let waiter = {
            let mut inner = self.inner.lock().await;
            inner.pending_replies.remove(alert_id)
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

    pub async fn submit_reply(
        &self,
        mut reply: Reply,
        ack_timeout: Duration,
    ) -> Result<(), String> {
        reply.text = reply.text.trim().to_string();
        if reply.text.is_empty() {
            return Err("Reply text must not be empty".to_string());
        }

        let (ack_tx, ack_rx) = oneshot::channel();
        let alert_id = reply.alert_id.clone();

        {
            let mut inner = self.inner.lock().await;
            if !inner.alerts.iter().any(|a| a.id == alert_id) {
                return Err("Alert not found".to_string());
            }
            let Some(&session_id) = inner.alert_sessions.get(&alert_id) else {
                return Err("Source is disconnected".to_string());
            };
            let Some(tx) = inner.sessions.get(&session_id).cloned() else {
                return Err("Source is disconnected".to_string());
            };
            if inner.pending_replies.contains_key(&alert_id) {
                return Err("A reply for this Alert is already in flight".to_string());
            }
            if tx.send(WsEnvelope::ReplySend { reply }).is_err() {
                return Err("Source is disconnected".to_string());
            }
            inner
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
                let mut inner = self.inner.lock().await;
                inner.pending_replies.remove(&alert_id);
                Err("Timed out waiting for Source acknowledgement".to_string())
            }
        }
    }

    pub async fn jump_to_alert(&self, alert_id: &str) -> Result<(), String> {
        let inner = self.inner.lock().await;
        let alert = inner
            .alerts
            .iter()
            .find(|a| a.id == alert_id)
            .cloned()
            .ok_or_else(|| "Alert not found".to_string())?;

        let Some(&session_id) = inner.alert_sessions.get(alert_id) else {
            return Err("Source is disconnected".to_string());
        };
        let Some(tx) = inner.sessions.get(&session_id) else {
            return Err("Source is disconnected".to_string());
        };

        tx.send(WsEnvelope::JumpRequest {
            alert_id: alert.id,
            source: alert.source,
        })
        .map_err(|_| "Source is disconnected".to_string())
    }

    pub async fn send_to_session(&self, session_id: Uuid, envelope: WsEnvelope) -> bool {
        let inner = self.inner.lock().await;
        match inner.sessions.get(&session_id) {
            Some(tx) => tx.send(envelope).is_ok(),
            None => false,
        }
    }

    pub async fn push(&self, alert: Alert) -> Alert {
        let mut inner = self.inner.lock().await;
        self.push_locked(&mut inner, alert)
    }

    pub async fn push_from_session(&self, session_id: Uuid, alert: Alert) -> Alert {
        let mut inner = self.inner.lock().await;
        inner.alert_sessions.insert(alert.id.clone(), session_id);
        self.push_locked(&mut inner, alert)
    }

    fn push_locked(&self, inner: &mut StoreInner, alert: Alert) -> Alert {
        let prev_status = inner.status_tuple();
        let was_expanded = inner.expanded;
        let suppressed = inner.is_suppressed();

        inner.alerts.retain(|existing| existing.id != alert.id);
        let insert_idx = inner
            .alerts
            .iter()
            .position(|existing| existing.kind.priority() >= alert.kind.priority())
            .unwrap_or(inner.alerts.len());
        inner.alerts.insert(insert_idx, alert.clone());

        let _ = self.events.send(BridgeEvent::AlertCreated(alert.clone()));

        if !suppressed {
            inner.expanded = true;
            if !was_expanded {
                let _ = self.events.send(BridgeEvent::CardExpanded);
            }
            self.sync_collapse_timer(inner);

            if !inner.chime_muted {
                let _ = self
                    .events
                    .send(BridgeEvent::ChimeRequested { kind: alert.kind });
            }
        }

        self.emit_status_if_changed(inner, prev_status);
        alert
    }

    pub async fn suppression_state(&self) -> SuppressionState {
        self.inner.lock().await.suppression_state()
    }

    pub async fn set_dnd_enabled(&self, enabled: bool) -> SuppressionState {
        let mut inner = self.inner.lock().await;
        let prev = inner.suppression_state();
        inner.dnd_enabled = enabled;
        self.apply_suppression_transition(&mut inner, prev)
    }

    pub async fn set_fullscreen_active(&self, active: bool) -> SuppressionState {
        let mut inner = self.inner.lock().await;
        let prev = inner.suppression_state();
        inner.fullscreen_active = active;
        self.apply_suppression_transition(&mut inner, prev)
    }

    pub async fn set_chime_muted(&self, muted: bool) -> SuppressionState {
        let mut inner = self.inner.lock().await;
        let prev = inner.suppression_state();
        inner.chime_muted = muted;
        self.apply_suppression_transition(&mut inner, prev)
    }

    fn apply_suppression_transition(
        &self,
        inner: &mut StoreInner,
        prev: SuppressionState,
    ) -> SuppressionState {
        let next = inner.suppression_state();
        if next.is_suppressed && !prev.is_suppressed && inner.expanded {
            inner.cancel_collapse_timer();
            inner.expanded = false;
            let _ = self.events.send(BridgeEvent::CardCollapsed);
        }
        if next != prev {
            let _ = self.events.send(BridgeEvent::SuppressionChanged(next));
        }
        next
    }

    pub async fn set_session_agent_activity(
        &self,
        session_id: Uuid,
        source_id: String,
        working: bool,
    ) {
        let trimmed = source_id.trim().to_string();
        if trimmed.is_empty() {
            return;
        }
        let mut inner = self.inner.lock().await;
        let prev_status = inner.status_tuple();

        if working {
            inner
                .working_by_session
                .entry(session_id)
                .or_default()
                .insert(trimmed);
        } else if let Some(set) = inner.working_by_session.get_mut(&session_id) {
            set.remove(&trimmed);
            if set.is_empty() {
                inner.working_by_session.remove(&session_id);
            }
        }

        self.emit_working_status_if_changed(&mut inner);
        self.emit_status_if_changed(&inner, prev_status);
    }

    pub async fn set_agent_activity(&self, source_id: String, working: bool) -> DotStatus {
        let trimmed = source_id.trim().to_string();
        let mut inner = self.inner.lock().await;
        let prev_status = inner.status_tuple();

        if !trimmed.is_empty() {
            if working {
                inner.http_working_sources.insert(trimmed);
            } else {
                inner.http_working_sources.remove(&trimmed);
            }
        }

        self.emit_working_status_if_changed(&mut inner);
        self.emit_status_if_changed(&inner, prev_status);
        inner.compute_dot_status()
    }

    pub async fn working_status(&self) -> WorkingStatus {
        self.inner.lock().await.last_working_status.clone()
    }

    pub async fn list(&self) -> Vec<Alert> {
        self.inner.lock().await.alerts.clone()
    }

    pub async fn state(&self) -> QueueState {
        self.inner.lock().await.snapshot()
    }

    pub async fn dismiss(&self, alert_id: &str) -> bool {
        let mut inner = self.inner.lock().await;
        let prev_status = inner.status_tuple();
        let before = inner.alerts.len();
        inner.alerts.retain(|alert| alert.id != alert_id);
        let removed = inner.alerts.len() < before;

        if removed {
            inner.alert_sessions.remove(alert_id);
            let _ = self.events.send(BridgeEvent::AlertDismissed {
                alert_id: alert_id.to_string(),
            });

            if inner.alerts.is_empty() {
                inner.cancel_collapse_timer();
                if inner.expanded {
                    inner.expanded = false;
                    let _ = self.events.send(BridgeEvent::CardCollapsed);
                }
            } else if inner.expanded {
                self.sync_collapse_timer(&mut inner);
            }

            self.emit_status_if_changed(&inner, prev_status);
        }

        removed
    }

    pub async fn expand_card(&self) -> bool {
        let mut inner = self.inner.lock().await;
        if inner.alerts.is_empty() {
            return false;
        }
        let was_expanded = inner.expanded;
        inner.expanded = true;
        if !was_expanded {
            let _ = self.events.send(BridgeEvent::CardExpanded);
        }
        self.sync_collapse_timer(&mut inner);
        true
    }

    pub async fn collapse_card(&self) -> bool {
        let mut inner = self.inner.lock().await;
        inner.cancel_collapse_timer();
        if inner.expanded {
            inner.expanded = false;
            let _ = self.events.send(BridgeEvent::CardCollapsed);
            true
        } else {
            false
        }
    }

    fn sync_collapse_timer(&self, inner: &mut StoreInner) {
        inner.cancel_collapse_timer();
        if !inner.expanded || inner.alerts.is_empty() || inner.has_sticky_alert() {
            return;
        }

        let generation = inner.timer_generation;
        let delay = inner.auto_collapse_duration;
        let store = self.clone();

        inner.collapse_timer = Some(tokio::spawn(async move {
            tokio::time::sleep(delay).await;
            let mut guard = store.inner.lock().await;
            if guard.timer_generation != generation {
                return;
            }
            if guard.expanded && !guard.has_sticky_alert() {
                guard.expanded = false;
                guard.collapse_timer = None;
                let _ = store.events.send(BridgeEvent::CardCollapsed);
            }
        }));
    }

    fn emit_working_status_if_changed(&self, inner: &mut StoreInner) {
        let next_status = inner.compute_working_status();
        if next_status != inner.last_working_status {
            inner.last_working_status = next_status.clone();
            let _ = self
                .events
                .send(BridgeEvent::WorkingStatusChanged(next_status));
        }
    }

    fn emit_status_if_changed(&self, inner: &StoreInner, prev: (DotStatus, usize, usize)) {
        let next = inner.status_tuple();
        if next != prev {
            let _ = self.events.send(BridgeEvent::DotStatusChanged {
                status: next.0,
                unread_count: next.1,
                working_count: next.2,
            });
        }
    }
}
