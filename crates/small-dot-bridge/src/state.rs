use crate::model::{Alert, DotStatus, QueueState};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{broadcast, Mutex};
use tokio::task::JoinHandle;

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
}

struct StoreInner {
    alerts: Vec<Alert>,
    expanded: bool,
    working_sources: HashSet<String>,
    auto_collapse_duration: Duration,
    timer_generation: u64,
    collapse_timer: Option<JoinHandle<()>>,
}

impl StoreInner {
    fn compute_dot_status(&self) -> DotStatus {
        if !self.alerts.is_empty() {
            DotStatus::UnreadAlert
        } else if !self.working_sources.is_empty() {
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

    fn snapshot(&self) -> QueueState {
        QueueState {
            alerts: self.alerts.clone(),
            expanded: self.expanded,
            dot_status: self.compute_dot_status(),
            working_count: self.working_sources.len(),
        }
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
        let (events, _) = broadcast::channel(channel_capacity);
        Self {
            inner: Arc::new(Mutex::new(StoreInner {
                alerts: Vec::new(),
                expanded: false,
                working_sources: HashSet::new(),
                auto_collapse_duration,
                timer_generation: 0,
                collapse_timer: None,
            })),
            events,
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<BridgeEvent> {
        self.events.subscribe()
    }

    pub async fn push(&self, alert: Alert) -> Alert {
        let mut inner = self.inner.lock().await;
        let prev_status = (
            inner.compute_dot_status(),
            inner.alerts.len(),
            inner.working_sources.len(),
        );
        let was_expanded = inner.expanded;

        let insert_idx = inner
            .alerts
            .iter()
            .position(|existing| existing.kind.priority() >= alert.kind.priority())
            .unwrap_or(inner.alerts.len());
        inner.alerts.insert(insert_idx, alert.clone());
        inner.expanded = true;

        let _ = self.events.send(BridgeEvent::AlertCreated(alert.clone()));
        if !was_expanded {
            let _ = self.events.send(BridgeEvent::CardExpanded);
        }

        self.sync_collapse_timer(&mut inner);
        self.emit_status_if_changed(&inner, prev_status);
        alert
    }

    pub async fn list(&self) -> Vec<Alert> {
        self.inner.lock().await.alerts.clone()
    }

    pub async fn state(&self) -> QueueState {
        self.inner.lock().await.snapshot()
    }

    pub async fn dismiss(&self, alert_id: &str) -> bool {
        let mut inner = self.inner.lock().await;
        let prev_status = (
            inner.compute_dot_status(),
            inner.alerts.len(),
            inner.working_sources.len(),
        );
        let before = inner.alerts.len();
        inner.alerts.retain(|alert| alert.id != alert_id);
        let removed = inner.alerts.len() < before;

        if removed {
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

    pub async fn set_agent_activity(&self, source_id: String, working: bool) -> DotStatus {
        let trimmed = source_id.trim().to_string();
        let mut inner = self.inner.lock().await;
        let prev_status = (
            inner.compute_dot_status(),
            inner.alerts.len(),
            inner.working_sources.len(),
        );

        if !trimmed.is_empty() {
            if working {
                inner.working_sources.insert(trimmed);
            } else {
                inner.working_sources.remove(&trimmed);
            }
        }

        self.emit_status_if_changed(&inner, prev_status);
        inner.compute_dot_status()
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

    fn emit_status_if_changed(
        &self,
        inner: &StoreInner,
        prev: (DotStatus, usize, usize),
    ) {
        let next = (
            inner.compute_dot_status(),
            inner.alerts.len(),
            inner.working_sources.len(),
        );
        if next != prev {
            let _ = self.events.send(BridgeEvent::DotStatusChanged {
                status: next.0,
                unread_count: next.1,
                working_count: next.2,
            });
        }
    }
}
