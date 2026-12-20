use small_dot_bridge::{
    Alert, AlertKind, AlertStore, HotkeyAction, HotkeyBindings, HotkeyError, HotkeyManager,
    HotkeyRegistrar, HotkeyStore, QuickChoice, Source, SourceKind,
};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Default)]
struct FakeRegistrar {
    registered: BTreeMap<String, HotkeyAction>,
    fail_on_register: BTreeSet<String>,
    register_calls: Vec<(String, HotkeyAction)>,
    unregister_calls: Vec<String>,
}

impl FakeRegistrar {
    fn fail_registering(&mut self, accelerator: &str) {
        self.fail_on_register.insert(accelerator.to_string());
    }
}

impl HotkeyRegistrar for FakeRegistrar {
    fn register(&mut self, accelerator: &str, action: HotkeyAction) -> Result<(), String> {
        self.register_calls.push((accelerator.to_string(), action));
        if self.fail_on_register.contains(accelerator) {
            return Err(format!("OS conflict: {accelerator} is already in use"));
        }
        if self.registered.contains_key(accelerator) {
            return Err(format!("already registered: {accelerator}"));
        }
        self.registered.insert(accelerator.to_string(), action);
        Ok(())
    }

    fn unregister(&mut self, accelerator: &str) -> Result<(), String> {
        self.unregister_calls.push(accelerator.to_string());
        if self.registered.remove(accelerator).is_none() {
            return Err(format!("not registered: {accelerator}"));
        }
        Ok(())
    }
}

#[test]
fn contextual_registration_registers_quick_choices_only_while_expanded_card_has_choices() {
    let registrar = FakeRegistrar::default();
    let mut manager = HotkeyManager::new(registrar, None).expect("init hotkey manager");

    // Defaults match spec
    assert_eq!(
        manager.bindings(),
        &HotkeyBindings {
            quick_choices: [
                "Ctrl+Alt+1".to_string(),
                "Ctrl+Alt+2".to_string(),
                "Ctrl+Alt+3".to_string(),
                "Ctrl+Alt+4".to_string(),
            ],
            dismiss: "Ctrl+Alt+X".to_string(),
            focus_reply: "Ctrl+Alt+R".to_string(),
        }
    );

    // Idle/collapsed: only Dismiss and FocusReply are registered; quick choices 1..4 are NOT registered
    assert_eq!(manager.resolve("Ctrl+Alt+X"), Some(HotkeyAction::Dismiss));
    assert_eq!(
        manager.resolve("Ctrl+Alt+R"),
        Some(HotkeyAction::FocusReply)
    );
    assert_eq!(manager.resolve("Ctrl+Alt+1"), None);
    assert_eq!(manager.resolve("Ctrl+Alt+2"), None);
    assert_eq!(manager.resolve("Ctrl+Alt+3"), None);
    assert_eq!(manager.resolve("Ctrl+Alt+4"), None);

    // Expanding a Card with 3 choices registers Ctrl+Alt+1..3 only
    manager
        .sync_card_context(true, 3)
        .expect("register 3 quick choices");
    assert_eq!(
        manager.resolve("Ctrl+Alt+1"),
        Some(HotkeyAction::QuickChoice { index: 0 })
    );
    assert_eq!(
        manager.resolve("Ctrl+Alt+2"),
        Some(HotkeyAction::QuickChoice { index: 1 })
    );
    assert_eq!(
        manager.resolve("Ctrl+Alt+3"),
        Some(HotkeyAction::QuickChoice { index: 2 })
    );
    assert_eq!(manager.resolve("Ctrl+Alt+4"), None);

    // Collapsing immediately unregisters all quick choices while keeping Dismiss & FocusReply
    manager
        .sync_card_context(false, 3)
        .expect("unregister quick choices on collapse");
    assert_eq!(manager.resolve("Ctrl+Alt+1"), None);
    assert_eq!(manager.resolve("Ctrl+Alt+2"), None);
    assert_eq!(manager.resolve("Ctrl+Alt+3"), None);
    assert_eq!(manager.resolve("Ctrl+Alt+X"), Some(HotkeyAction::Dismiss));
    assert_eq!(
        manager.resolve("Ctrl+Alt+R"),
        Some(HotkeyAction::FocusReply)
    );

    // Expanding a Card with 0 choices keeps quick choices unregistered
    manager
        .sync_card_context(true, 0)
        .expect("expanded card without choices");
    assert_eq!(manager.resolve("Ctrl+Alt+1"), None);
}

#[test]
fn remapping_re_registers_at_runtime_persists_to_disk_and_reloads_after_restart() {
    let temp_path = std::env::temp_dir().join(format!(
        "small-dot-hotkeys-test-{}.json",
        uuid::Uuid::new_v4()
    ));
    let store = HotkeyStore::new(temp_path.clone());

    let mut manager =
        HotkeyManager::new(FakeRegistrar::default(), Some(store.clone())).expect("init manager");
    manager
        .sync_card_context(true, 2)
        .expect("register 2 active quick choices");

    // Remap all bindings with mixed casing/order to verify normalization too
    let updated = manager
        .update_bindings(HotkeyBindings {
            quick_choices: [
                "shift+ctrl+1".to_string(),
                "shift+ctrl+2".to_string(),
                "shift+ctrl+3".to_string(),
                "shift+ctrl+4".to_string(),
            ],
            dismiss: "alt + shift + d".to_string(),
            focus_reply: "ctrl+shift+r".to_string(),
        })
        .expect("remap hotkeys");

    assert_eq!(updated.quick_choices[0], "Ctrl+Shift+1");
    assert_eq!(updated.quick_choices[1], "Ctrl+Shift+2");
    assert_eq!(updated.dismiss, "Alt+Shift+D");
    assert_eq!(updated.focus_reply, "Ctrl+Shift+R");

    // Old bindings are unregistered; new bindings are active immediately
    assert_eq!(manager.resolve("Ctrl+Alt+X"), None);
    assert_eq!(manager.resolve("Ctrl+Alt+R"), None);
    assert_eq!(manager.resolve("Ctrl+Alt+1"), None);
    assert_eq!(manager.resolve("Ctrl+Alt+2"), None);

    assert_eq!(manager.resolve("Alt+Shift+D"), Some(HotkeyAction::Dismiss));
    assert_eq!(
        manager.resolve("Ctrl+Shift+R"),
        Some(HotkeyAction::FocusReply)
    );
    assert_eq!(
        manager.resolve("Ctrl+Shift+1"),
        Some(HotkeyAction::QuickChoice { index: 0 })
    );
    assert_eq!(
        manager.resolve("Ctrl+Shift+2"),
        Some(HotkeyAction::QuickChoice { index: 1 })
    );
    // Choice 3 and 4 remain unregistered because only 2 choices are active
    assert_eq!(manager.resolve("Ctrl+Shift+3"), None);
    assert_eq!(manager.resolve("Ctrl+Shift+4"), None);

    // Simulate app restart with a fresh HotkeyManager reading the same HotkeyStore
    let restarted =
        HotkeyManager::new(FakeRegistrar::default(), Some(store)).expect("restart manager");
    assert_eq!(restarted.bindings(), &updated);
    assert_eq!(
        restarted.resolve("Alt+Shift+D"),
        Some(HotkeyAction::Dismiss)
    );
    assert_eq!(
        restarted.resolve("Ctrl+Shift+R"),
        Some(HotkeyAction::FocusReply)
    );
    // On restart, Card is collapsed so quick choices are not registered
    assert_eq!(restarted.resolve("Ctrl+Shift+1"), None);

    let _ = std::fs::remove_file(&temp_path);
}

#[test]
fn update_bindings_rejects_invalid_and_duplicate_accelerators_without_disrupting_active_hotkeys() {
    let mut manager =
        HotkeyManager::new(FakeRegistrar::default(), None).expect("init hotkey manager");

    // Missing modifier
    let no_modifier = HotkeyBindings {
        dismiss: "X".to_string(),
        ..HotkeyBindings::default()
    };
    let err = manager
        .update_bindings(no_modifier)
        .expect_err("must reject key without modifier");
    assert!(matches!(err, HotkeyError::InvalidAccelerator { .. }));

    // Unknown key token
    let bad_key = HotkeyBindings {
        focus_reply: "Ctrl+Alt+Banana".to_string(),
        ..HotkeyBindings::default()
    };
    let err = manager
        .update_bindings(bad_key)
        .expect_err("must reject unknown key");
    assert!(matches!(err, HotkeyError::InvalidAccelerator { .. }));

    // Duplicate binding (even with different modifier order/casing)
    let duplicate = HotkeyBindings {
        focus_reply: "alt+ctrl+x".to_string(),
        ..HotkeyBindings::default()
    };
    let err = manager
        .update_bindings(duplicate)
        .expect_err("must reject duplicate binding");
    assert_eq!(
        err,
        HotkeyError::DuplicateBinding {
            accelerator: "Ctrl+Alt+X".to_string()
        }
    );

    // Original defaults remain registered and intact
    assert_eq!(manager.resolve("Ctrl+Alt+X"), Some(HotkeyAction::Dismiss));
    assert_eq!(
        manager.resolve("Ctrl+Alt+R"),
        Some(HotkeyAction::FocusReply)
    );
}

#[test]
fn os_registration_failure_rolls_back_previous_bindings_and_surfaces_error() {
    let temp_path = std::env::temp_dir().join(format!(
        "small-dot-hotkeys-rollback-{}.json",
        uuid::Uuid::new_v4()
    ));
    let store = HotkeyStore::new(temp_path.clone());

    let mut registrar = FakeRegistrar::default();
    registrar.fail_registering("Ctrl+Shift+R");

    let mut manager =
        HotkeyManager::new(registrar, Some(store.clone())).expect("init manager with defaults");
    manager.sync_card_context(true, 1).expect("1 active choice");

    let conflicting = HotkeyBindings {
        dismiss: "Ctrl+Shift+X".to_string(),
        focus_reply: "Ctrl+Shift+R".to_string(), // will fail OS registration
        ..HotkeyBindings::default()
    };

    let err = manager
        .update_bindings(conflicting)
        .expect_err("OS conflict must surface error");
    assert!(matches!(
        err,
        HotkeyError::RegistrationFailed { ref accelerator, .. } if accelerator == "Ctrl+Shift+R"
    ));

    // Previous bindings were restored and conflicting binding was NOT persisted
    assert_eq!(manager.bindings(), &HotkeyBindings::default());
    assert_eq!(manager.resolve("Ctrl+Alt+X"), Some(HotkeyAction::Dismiss));
    assert_eq!(
        manager.resolve("Ctrl+Alt+R"),
        Some(HotkeyAction::FocusReply)
    );
    assert_eq!(
        manager.resolve("Ctrl+Alt+1"),
        Some(HotkeyAction::QuickChoice { index: 0 })
    );
    assert_eq!(manager.resolve("Ctrl+Shift+X"), None);
    assert_eq!(store.load_saved(), None);

    let _ = std::fs::remove_file(&temp_path);
}

#[tokio::test]
async fn sync_from_queue_state_tracks_alert_store_expand_collapse_and_dismiss() {
    let store = AlertStore::new(16);
    let mut manager =
        HotkeyManager::new(FakeRegistrar::default(), None).expect("init hotkey manager");

    // Push an input_needed alert with 2 quick choices -> Card expands automatically
    store
        .push(Alert {
            id: "alert-1".to_string(),
            kind: AlertKind::InputNeeded,
            source: Source {
                id: "orca:claude".to_string(),
                name: "Claude".to_string(),
                kind: SourceKind::OrcaAgent,
                workspace_id: None,
                terminal_id: None,
                session_id: None,
            },
            message: "Proceed?".to_string(),
            choices: Some(vec![
                QuickChoice {
                    id: "c1".to_string(),
                    label: "Yes".to_string(),
                    value: "yes".to_string(),
                },
                QuickChoice {
                    id: "c2".to_string(),
                    label: "No".to_string(),
                    value: "no".to_string(),
                },
            ]),
            created_at: "2026-12-20T09:00:00Z".to_string(),
        })
        .await;

    let state = store.state().await;
    manager
        .sync_from_queue_state(&state, 0)
        .expect("sync expanded with 2 choices");
    assert_eq!(
        manager.resolve("Ctrl+Alt+1"),
        Some(HotkeyAction::QuickChoice { index: 0 })
    );
    assert_eq!(
        manager.resolve("Ctrl+Alt+2"),
        Some(HotkeyAction::QuickChoice { index: 1 })
    );
    assert_eq!(manager.resolve("Ctrl+Alt+3"), None);

    // Dismissing the alert collapses the Card and unregisters quick choices immediately
    store.dismiss("alert-1").await;
    let state_after_dismiss = store.state().await;
    manager
        .sync_from_queue_state(&state_after_dismiss, 0)
        .expect("sync after dismiss");
    assert_eq!(manager.resolve("Ctrl+Alt+1"), None);
    assert_eq!(manager.resolve("Ctrl+Alt+2"), None);
    assert_eq!(manager.resolve("Ctrl+Alt+X"), Some(HotkeyAction::Dismiss));
}
