use chrono::Utc;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AlertKind {
    InputNeeded,
    TaskDone,
    BotMessage,
}

impl AlertKind {
    pub fn priority(self) -> u8 {
        match self {
            AlertKind::InputNeeded => 0,
            AlertKind::TaskDone | AlertKind::BotMessage => 1,
        }
    }

    pub fn is_sticky(self) -> bool {
        matches!(self, AlertKind::InputNeeded)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SourceKind {
    OrcaAgent,
    OrcaBot,
    Webhook,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub id: String,
    pub name: String,
    pub kind: SourceKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub workspace_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub terminal_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub session_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickChoice {
    pub id: String,
    pub label: String,
    pub value: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Alert {
    pub id: String,
    pub kind: AlertKind,
    pub source: Source,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub choices: Option<Vec<QuickChoice>>,
    pub created_at: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DotStatus {
    Idle,
    Working,
    UnreadAlert,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SuppressionState {
    pub dnd_enabled: bool,
    pub fullscreen_active: bool,
    pub is_suppressed: bool,
    pub chime_muted: bool,
}

impl SuppressionState {
    pub fn new(dnd_enabled: bool, fullscreen_active: bool, chime_muted: bool) -> Self {
        Self {
            dnd_enabled,
            fullscreen_active,
            is_suppressed: dnd_enabled || fullscreen_active,
            chime_muted,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueState {
    pub alerts: Vec<Alert>,
    pub expanded: bool,
    pub dot_status: DotStatus,
    pub working_count: usize,
    #[serde(default)]
    pub suppression: SuppressionState,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentActivityPayload {
    pub source_id: String,
    pub working: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Reply {
    pub alert_id: String,
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub choice_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkingStatus {
    pub working: bool,
    pub working_source_ids: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum WsEnvelope {
    #[serde(rename = "alert.created")]
    AlertCreated { alert: Alert },
    #[serde(rename = "agent.activity", rename_all = "camelCase")]
    AgentActivity {
        source_id: String,
        working: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        workspace_id: Option<String>,
    },
    #[serde(rename = "reply.send")]
    ReplySend { reply: Reply },
    #[serde(rename = "reply.ack", rename_all = "camelCase")]
    ReplyAck {
        alert_id: String,
        ok: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
    #[serde(rename = "jump.request", rename_all = "camelCase")]
    JumpRequest { alert_id: String, source: Source },
    #[serde(rename = "ping")]
    Ping { ts: i64 },
    #[serde(rename = "pong")]
    Pong { ts: i64 },
}

impl Alert {
    pub fn validate_and_normalize(mut self) -> Result<Self, String> {
        self.id = self.id.trim().to_string();
        if self.id.is_empty() {
            return Err("alert id must not be empty".to_string());
        }
        self.message = self.message.trim().to_string();
        if self.message.is_empty() {
            return Err("message must not be empty".to_string());
        }
        self.source.id = self.source.id.trim().to_string();
        self.source.name = self.source.name.trim().to_string();
        if self.source.id.is_empty() || self.source.name.is_empty() {
            return Err("source.id and source.name must not be empty".to_string());
        }
        self.created_at = self.created_at.trim().to_string();
        if self.created_at.is_empty() {
            return Err("createdAt must not be empty".to_string());
        }
        self.choices = normalize_choices(self.choices)?;
        Ok(self)
    }
}

fn normalize_choices(choices: Option<Vec<QuickChoice>>) -> Result<Option<Vec<QuickChoice>>, String> {
    match choices {
        Some(list) => {
            if list.len() > 4 {
                return Err("choices must contain at most 4 options".to_string());
            }
            let mut normalized = Vec::with_capacity(list.len());
            for choice in list {
                let id = choice.id.trim().to_string();
                let label = choice.label.trim().to_string();
                let value = choice.value.trim().to_string();
                if id.is_empty() || label.is_empty() || value.is_empty() {
                    return Err(
                        "each choice must have non-empty id, label, and value".to_string()
                    );
                }
                normalized.push(QuickChoice { id, label, value });
            }
            if normalized.is_empty() {
                Ok(None)
            } else {
                Ok(Some(normalized))
            }
        }
        None => Ok(None),
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(untagged)]
pub enum WebhookSource {
    Name(String),
    Structured(Source),
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebhookAlertPayload {
    pub kind: AlertKind,
    pub source: WebhookSource,
    pub message: String,
    pub choices: Option<Vec<QuickChoice>>,
}

impl WebhookAlertPayload {
    pub fn into_alert(self) -> Result<Alert, String> {
        let message = self.message.trim().to_string();
        if message.is_empty() {
            return Err("message must not be empty".to_string());
        }

        let source = match self.source {
            WebhookSource::Name(name) => {
                let trimmed = name.trim().to_string();
                if trimmed.is_empty() {
                    return Err("source must not be empty".to_string());
                }
                Source {
                    id: format!("webhook:{}", trimmed.to_lowercase().replace(' ', "-")),
                    name: trimmed,
                    kind: SourceKind::Webhook,
                    workspace_id: None,
                    terminal_id: None,
                    session_id: None,
                }
            }
            WebhookSource::Structured(mut src) => {
                src.id = src.id.trim().to_string();
                src.name = src.name.trim().to_string();
                if src.id.is_empty() || src.name.is_empty() {
                    return Err("source.id and source.name must not be empty".to_string());
                }
                src
            }
        };

        let choices = match self.choices {
            Some(list) => {
                if list.len() > 4 {
                    return Err("choices must contain at most 4 options".to_string());
                }
                let mut normalized = Vec::with_capacity(list.len());
                for choice in list {
                    let id = choice.id.trim().to_string();
                    let label = choice.label.trim().to_string();
                    let value = choice.value.trim().to_string();
                    if id.is_empty() || label.is_empty() || value.is_empty() {
                        return Err("each choice must have non-empty id, label, and value".to_string());
                    }
                    normalized.push(QuickChoice { id, label, value });
                }
                if normalized.is_empty() {
                    None
                } else {
                    Some(normalized)
                }
            }
            None => None,
        };

        Ok(Alert {
            id: Uuid::new_v4().to_string(),
            kind: self.kind,
            source,
            message,
            choices,
            created_at: Utc::now().to_rfc3339(),
        })
    }
}
