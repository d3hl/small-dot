use crate::model::Alert;
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use tokio::sync::{broadcast, RwLock};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum BridgeEvent {
    AlertCreated(Alert),
    AlertDismissed { alert_id: String },
}

#[derive(Clone)]
pub struct AlertStore {
    alerts: Arc<RwLock<Vec<Alert>>>,
    events: broadcast::Sender<BridgeEvent>,
}

impl AlertStore {
    pub fn new(channel_capacity: usize) -> Self {
        let (events, _) = broadcast::channel(channel_capacity);
        Self {
            alerts: Arc::new(RwLock::new(Vec::new())),
            events,
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<BridgeEvent> {
        self.events.subscribe()
    }

    pub async fn push(&self, alert: Alert) -> Alert {
        let mut alerts = self.alerts.write().await;
        alerts.insert(0, alert.clone());
        let _ = self.events.send(BridgeEvent::AlertCreated(alert.clone()));
        alert
    }

    pub async fn list(&self) -> Vec<Alert> {
        self.alerts.read().await.clone()
    }

    pub async fn dismiss(&self, alert_id: &str) -> bool {
        let mut alerts = self.alerts.write().await;
        let before = alerts.len();
        alerts.retain(|alert| alert.id != alert_id);
        let removed = alerts.len() < before;
        if removed {
            let _ = self.events.send(BridgeEvent::AlertDismissed {
                alert_id: alert_id.to_string(),
            });
        }
        removed
    }
}
