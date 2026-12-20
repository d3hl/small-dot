use crate::model::QueueState;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::fmt;
use std::fs;
use std::path::PathBuf;

pub const DEFAULT_QUICK_CHOICE_HOTKEYS: [&str; 4] =
    ["Ctrl+Alt+1", "Ctrl+Alt+2", "Ctrl+Alt+3", "Ctrl+Alt+4"];
pub const DEFAULT_DISMISS_HOTKEY: &str = "Ctrl+Alt+X";
pub const DEFAULT_FOCUS_REPLY_HOTKEY: &str = "Ctrl+Alt+R";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HotkeyBindings {
    pub quick_choices: [String; 4],
    pub dismiss: String,
    pub focus_reply: String,
}

impl Default for HotkeyBindings {
    fn default() -> Self {
        Self {
            quick_choices: [
                DEFAULT_QUICK_CHOICE_HOTKEYS[0].to_string(),
                DEFAULT_QUICK_CHOICE_HOTKEYS[1].to_string(),
                DEFAULT_QUICK_CHOICE_HOTKEYS[2].to_string(),
                DEFAULT_QUICK_CHOICE_HOTKEYS[3].to_string(),
            ],
            dismiss: DEFAULT_DISMISS_HOTKEY.to_string(),
            focus_reply: DEFAULT_FOCUS_REPLY_HOTKEY.to_string(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum HotkeyAction {
    QuickChoice { index: usize },
    Dismiss,
    FocusReply,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HotkeyError {
    InvalidAccelerator {
        field: String,
        value: String,
        reason: String,
    },
    DuplicateBinding {
        accelerator: String,
    },
    RegistrationFailed {
        accelerator: String,
        reason: String,
    },
    PersistenceFailed(String),
}

impl fmt::Display for HotkeyError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            HotkeyError::InvalidAccelerator {
                field,
                value,
                reason,
            } => write!(f, "Invalid hotkey for {field} ({value:?}): {reason}"),
            HotkeyError::DuplicateBinding { accelerator } => {
                write!(f, "Duplicate hotkey binding: {accelerator}")
            }
            HotkeyError::RegistrationFailed {
                accelerator,
                reason,
            } => write!(f, "Failed to register hotkey {accelerator}: {reason}"),
            HotkeyError::PersistenceFailed(reason) => {
                write!(f, "Failed to persist hotkey bindings: {reason}")
            }
        }
    }
}

impl std::error::Error for HotkeyError {}

fn normalize_modifier(token: &str) -> Option<(u8, &'static str)> {
    match token.to_ascii_lowercase().as_str() {
        "ctrl" | "control" | "cmdorctrl" | "commandorcontrol" => Some((0, "Ctrl")),
        "alt" | "option" => Some((1, "Alt")),
        "shift" => Some((2, "Shift")),
        "super" | "meta" | "win" | "cmd" | "command" => Some((3, "Super")),
        _ => None,
    }
}

fn normalize_key(token: &str) -> Option<String> {
    let trimmed = token.trim();
    if trimmed.is_empty() {
        return None;
    }

    if trimmed.len() == 1 {
        let ch = trimmed.chars().next()?;
        if ch.is_ascii_digit() || ch.is_ascii_alphabetic() {
            return Some(ch.to_ascii_uppercase().to_string());
        }
        return None;
    }

    let lower = trimmed.to_ascii_lowercase();
    if let Some(rest) = lower.strip_prefix('f') {
        if let Ok(num) = rest.parse::<u8>() {
            if (1..=24).contains(&num) {
                return Some(format!("F{num}"));
            }
        }
    }

    let named = match lower.as_str() {
        "space" => "Space",
        "enter" | "return" => "Enter",
        "esc" | "escape" => "Escape",
        "tab" => "Tab",
        "backspace" => "Backspace",
        "delete" | "del" => "Delete",
        "insert" | "ins" => "Insert",
        "home" => "Home",
        "end" => "End",
        "pageup" | "pgup" => "PageUp",
        "pagedown" | "pgdn" => "PageDown",
        "up" | "arrowup" => "Up",
        "down" | "arrowdown" => "Down",
        "left" | "arrowleft" => "Left",
        "right" | "arrowright" => "Right",
        _ => return None,
    };

    Some(named.to_string())
}

/// Validates and canonicalizes an accelerator string (e.g. `"ctrl + alt + x"` -> `"Ctrl+Alt+X"`).
pub fn normalize_accelerator(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("accelerator must not be empty".to_string());
    }

    let mut modifiers: BTreeMap<u8, &'static str> = BTreeMap::new();
    let mut key: Option<String> = None;

    for part in trimmed.split('+') {
        let token = part.trim();
        if token.is_empty() {
            return Err("accelerator contains an empty token".to_string());
        }
        if let Some((order, canonical)) = normalize_modifier(token) {
            if modifiers.insert(order, canonical).is_some() {
                return Err(format!("duplicate modifier {canonical}"));
            }
        } else if let Some(canonical_key) = normalize_key(token) {
            if key.is_some() {
                return Err("accelerator must contain exactly one non-modifier key".to_string());
            }
            key = Some(canonical_key);
        } else {
            return Err(format!("unsupported key or modifier '{token}'"));
        }
    }

    if modifiers.is_empty() {
        return Err(
            "global hotkey must include at least one modifier (Ctrl, Alt, Shift, or Super)"
                .to_string(),
        );
    }
    let Some(canonical_key) = key else {
        return Err("accelerator must include a non-modifier key".to_string());
    };

    let mut parts: Vec<String> = modifiers.into_values().map(String::from).collect();
    parts.push(canonical_key);
    Ok(parts.join("+"))
}

impl HotkeyBindings {
    pub fn validate_and_normalize(self) -> Result<Self, HotkeyError> {
        let mut normalized_choices: Vec<String> = Vec::with_capacity(4);
        for (idx, raw) in self.quick_choices.into_iter().enumerate() {
            let norm =
                normalize_accelerator(&raw).map_err(|reason| HotkeyError::InvalidAccelerator {
                    field: format!("quickChoices[{idx}]"),
                    value: raw,
                    reason,
                })?;
            normalized_choices.push(norm);
        }

        let dismiss = normalize_accelerator(&self.dismiss).map_err(|reason| {
            HotkeyError::InvalidAccelerator {
                field: "dismiss".to_string(),
                value: self.dismiss,
                reason,
            }
        })?;

        let focus_reply = normalize_accelerator(&self.focus_reply).map_err(|reason| {
            HotkeyError::InvalidAccelerator {
                field: "focusReply".to_string(),
                value: self.focus_reply,
                reason,
            }
        })?;

        let mut seen = BTreeSet::new();
        for accel in normalized_choices
            .iter()
            .chain(std::iter::once(&dismiss))
            .chain(std::iter::once(&focus_reply))
        {
            if !seen.insert(accel.clone()) {
                return Err(HotkeyError::DuplicateBinding {
                    accelerator: accel.clone(),
                });
            }
        }

        let quick_choices: [String; 4] = normalized_choices
            .try_into()
            .expect("quick_choices always has 4 entries");

        Ok(Self {
            quick_choices,
            dismiss,
            focus_reply,
        })
    }

    fn desired_registrations(&self, active_choice_count: usize) -> BTreeMap<String, HotkeyAction> {
        let mut desired = BTreeMap::new();
        desired.insert(self.dismiss.clone(), HotkeyAction::Dismiss);
        desired.insert(self.focus_reply.clone(), HotkeyAction::FocusReply);
        for (index, accelerator) in self
            .quick_choices
            .iter()
            .enumerate()
            .take(active_choice_count.min(4))
        {
            desired.insert(accelerator.clone(), HotkeyAction::QuickChoice { index });
        }
        desired
    }
}

#[derive(Debug, Clone)]
pub struct HotkeyStore {
    path: PathBuf,
}

impl HotkeyStore {
    pub fn new(path: PathBuf) -> Self {
        Self { path }
    }

    pub fn load_saved(&self) -> Option<HotkeyBindings> {
        let raw = fs::read_to_string(&self.path).ok()?;
        let parsed: HotkeyBindings = serde_json::from_str(&raw).ok()?;
        parsed.validate_and_normalize().ok()
    }

    pub fn load_or_default(&self) -> HotkeyBindings {
        self.load_saved().unwrap_or_default()
    }

    pub fn save(&self, bindings: &HotkeyBindings) -> std::io::Result<()> {
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent)?;
        }
        let serialized = serde_json::to_string_pretty(bindings)
            .map_err(|err| std::io::Error::new(std::io::ErrorKind::InvalidData, err))?;
        fs::write(&self.path, serialized)
    }
}

/// Platform/OS seam for registering and unregistering global shortcuts.
pub trait HotkeyRegistrar: Send {
    fn register(&mut self, accelerator: &str, action: HotkeyAction) -> Result<(), String>;
    fn unregister(&mut self, accelerator: &str) -> Result<(), String>;
}

pub struct HotkeyManager<R: HotkeyRegistrar> {
    registrar: R,
    store: Option<HotkeyStore>,
    bindings: HotkeyBindings,
    registered: BTreeMap<String, HotkeyAction>,
    active_choice_count: usize,
}

impl<R: HotkeyRegistrar> HotkeyManager<R> {
    pub fn new(registrar: R, store: Option<HotkeyStore>) -> Result<Self, HotkeyError> {
        let bindings = store
            .as_ref()
            .map(HotkeyStore::load_or_default)
            .unwrap_or_default();

        let mut manager = Self {
            registrar,
            store,
            bindings: bindings.clone(),
            registered: BTreeMap::new(),
            active_choice_count: 0,
        };

        let desired = bindings.desired_registrations(0);
        manager.apply_registration_diff(&desired)?;
        Ok(manager)
    }

    /// Initializes the manager without failing startup if a default/saved hotkey conflicts
    /// with another application; any registration failures are returned alongside the manager.
    pub fn new_best_effort(registrar: R, store: Option<HotkeyStore>) -> (Self, Vec<HotkeyError>) {
        let bindings = store
            .as_ref()
            .map(HotkeyStore::load_or_default)
            .unwrap_or_default();

        let mut manager = Self {
            registrar,
            store,
            bindings: bindings.clone(),
            registered: BTreeMap::new(),
            active_choice_count: 0,
        };

        let mut errors = Vec::new();
        for (accel, action) in bindings.desired_registrations(0) {
            match manager.registrar.register(&accel, action) {
                Ok(()) => {
                    manager.registered.insert(accel, action);
                }
                Err(reason) => {
                    errors.push(HotkeyError::RegistrationFailed {
                        accelerator: accel,
                        reason,
                    });
                }
            }
        }

        (manager, errors)
    }

    pub fn bindings(&self) -> &HotkeyBindings {
        &self.bindings
    }

    pub fn registered(&self) -> &BTreeMap<String, HotkeyAction> {
        &self.registered
    }

    pub fn registrar(&self) -> &R {
        &self.registrar
    }

    pub fn registrar_mut(&mut self) -> &mut R {
        &mut self.registrar
    }

    pub fn resolve(&self, accelerator: &str) -> Option<HotkeyAction> {
        let key = normalize_accelerator(accelerator).ok()?;
        self.registered.get(&key).copied()
    }

    /// Synchronizes dynamic quick-choice hotkeys with the active Card's state.
    /// Quick-choice hotkeys are registered only while an expanded Card has choices
    /// and are unregistered immediately when collapsed or dismissed.
    pub fn sync_card_context(
        &mut self,
        expanded: bool,
        choice_count: usize,
    ) -> Result<(), HotkeyError> {
        let next_choice_count = if expanded { choice_count.min(4) } else { 0 };
        if next_choice_count == self.active_choice_count {
            return Ok(());
        }

        let desired = self.bindings.desired_registrations(next_choice_count);
        self.apply_registration_diff(&desired)?;
        self.active_choice_count = next_choice_count;
        Ok(())
    }

    pub fn sync_from_queue_state(
        &mut self,
        state: &QueueState,
        active_index: usize,
    ) -> Result<(), HotkeyError> {
        let choice_count = if state.expanded {
            state
                .alerts
                .get(active_index)
                .and_then(|alert| alert.choices.as_ref())
                .map(|choices| choices.len().min(4))
                .unwrap_or(0)
        } else {
            0
        };
        self.sync_card_context(state.expanded, choice_count)
    }

    /// Validates, re-registers at runtime, and persists updated hotkey bindings.
    /// If OS registration fails for any binding, rolls back to the previous bindings
    /// and does not persist the failed configuration.
    pub fn update_bindings(&mut self, next: HotkeyBindings) -> Result<HotkeyBindings, HotkeyError> {
        let normalized = next.validate_and_normalize()?;
        let desired = normalized.desired_registrations(self.active_choice_count);

        self.apply_registration_diff(&desired)?;

        if let Some(store) = &self.store {
            if let Err(err) = store.save(&normalized) {
                // Roll back registrations if persistence fails so runtime state matches disk.
                let previous = self
                    .bindings
                    .desired_registrations(self.active_choice_count);
                let _ = self.apply_registration_diff(&previous);
                return Err(HotkeyError::PersistenceFailed(err.to_string()));
            }
        }

        self.bindings = normalized.clone();
        Ok(normalized)
    }

    fn apply_registration_diff(
        &mut self,
        desired: &BTreeMap<String, HotkeyAction>,
    ) -> Result<(), HotkeyError> {
        let previous = self.registered.clone();

        let to_unregister: Vec<(String, HotkeyAction)> = previous
            .iter()
            .filter(|(accel, action)| desired.get(*accel) != Some(*action))
            .map(|(accel, action)| (accel.clone(), *action))
            .collect();

        let to_register: Vec<(String, HotkeyAction)> = desired
            .iter()
            .filter(|(accel, action)| previous.get(*accel) != Some(*action))
            .map(|(accel, action)| (accel.clone(), *action))
            .collect();

        let mut unregistered: Vec<(String, HotkeyAction)> = Vec::new();
        for (accel, prev_action) in to_unregister {
            let _ = self.registrar.unregister(&accel);
            self.registered.remove(&accel);
            unregistered.push((accel, prev_action));
        }

        let mut newly_registered: Vec<String> = Vec::new();
        for (accel, action) in to_register {
            match self.registrar.register(&accel, action) {
                Ok(()) => {
                    self.registered.insert(accel.clone(), action);
                    newly_registered.push(accel);
                }
                Err(reason) => {
                    // Roll back newly registered accelerators and restore previous ones.
                    for added in newly_registered.into_iter().rev() {
                        let _ = self.registrar.unregister(&added);
                        self.registered.remove(&added);
                    }
                    for (restored_accel, restored_action) in unregistered {
                        if self
                            .registrar
                            .register(&restored_accel, restored_action)
                            .is_ok()
                        {
                            self.registered.insert(restored_accel, restored_action);
                        }
                    }
                    return Err(HotkeyError::RegistrationFailed {
                        accelerator: accel,
                        reason,
                    });
                }
            }
        }

        Ok(())
    }
}
