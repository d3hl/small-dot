use serde_json::json;
use small_dot_bridge::{
    start_bridge, AlertKind, BridgeConfig, BridgeEvent, DotStatus, SettingsStore, SuppressionState,
};
use std::time::Duration;
use tokio::sync::broadcast;
use uuid::Uuid;

fn authed_client(token: &str) -> reqwest::Client {
    let mut headers = reqwest::header::HeaderMap::new();
    headers.insert(
        reqwest::header::AUTHORIZATION,
        reqwest::header::HeaderValue::from_str(&format!("Bearer {token}")).unwrap(),
    );
    reqwest::Client::builder()
        .default_headers(headers)
        .build()
        .unwrap()
}

fn temp_settings_path() -> std::path::PathBuf {
    std::env::temp_dir().join(format!("small-dot-suppression-{}.json", Uuid::new_v4()))
}

async fn drain_events(
    events: &mut broadcast::Receiver<BridgeEvent>,
    window: Duration,
) -> Vec<BridgeEvent> {
    let mut collected = Vec::new();
    let deadline = tokio::time::Instant::now() + window;
    loop {
        let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
        if remaining.is_zero() {
            break;
        }
        match tokio::time::timeout(remaining, events.recv()).await {
            Ok(Ok(ev)) => collected.push(ev),
            _ => break,
        }
    }
    collected
}

#[tokio::test]
async fn unsuppressed_unmuted_alerts_emit_chime_requested_for_each_alert_kind() {
    let bridge = start_bridge(BridgeConfig::ephemeral())
        .await
        .expect("bridge should start");
    let mut events = bridge.subscribe();
    let token = bridge.bearer_token().await;
    let client = authed_client(&token);
    let url = format!("http://{}/alerts", bridge.addr());

    client
        .post(&url)
        .json(&json!({
            "kind": "input_needed",
            "source": "Claude",
            "message": "Approve migration?"
        }))
        .send()
        .await
        .expect("POST /alerts should succeed");

    client
        .post(&url)
        .json(&json!({
            "kind": "task_done",
            "source": "Codex",
            "message": "Build finished"
        }))
        .send()
        .await
        .expect("POST /alerts should succeed");

    let collected = drain_events(&mut events, Duration::from_millis(200)).await;
    let chimes: Vec<AlertKind> = collected
        .iter()
        .filter_map(|ev| match ev {
            BridgeEvent::ChimeRequested { kind } => Some(*kind),
            _ => None,
        })
        .collect();

    assert_eq!(chimes, vec![AlertKind::InputNeeded, AlertKind::TaskDone]);
    assert!(bridge.queue_state().await.expanded);

    bridge.shutdown().await;
}

#[tokio::test]
async fn manual_dnd_suppresses_card_expansion_and_chime_while_queuing_alerts() {
    let bridge = start_bridge(BridgeConfig::ephemeral())
        .await
        .expect("bridge should start");
    let mut events = bridge.subscribe();
    let token = bridge.bearer_token().await;
    let client = authed_client(&token);
    let url = format!("http://{}/alerts", bridge.addr());

    let state = bridge.set_dnd_enabled(true).await;
    assert_eq!(
        state,
        SuppressionState {
            dnd_enabled: true,
            fullscreen_active: false,
            is_suppressed: true,
            chime_muted: false,
        }
    );

    let response = client
        .post(&url)
        .json(&json!({
            "kind": "input_needed",
            "source": "Claude",
            "message": "Need approval while in DND"
        }))
        .send()
        .await
        .expect("POST /alerts should succeed");
    assert_eq!(response.status(), reqwest::StatusCode::CREATED);

    let collected = drain_events(&mut events, Duration::from_millis(200)).await;
    assert!(
        collected
            .iter()
            .any(|ev| matches!(ev, BridgeEvent::SuppressionChanged(s) if s.is_suppressed)),
        "should emit SuppressionChanged when DND is enabled"
    );
    assert!(
        collected
            .iter()
            .any(|ev| matches!(ev, BridgeEvent::AlertCreated(_))),
        "should still emit AlertCreated while suppressed"
    );
    assert!(
        !collected
            .iter()
            .any(|ev| matches!(ev, BridgeEvent::CardExpanded)),
        "must not auto-expand Card while DND is active"
    );
    assert!(
        !collected
            .iter()
            .any(|ev| matches!(ev, BridgeEvent::ChimeRequested { .. })),
        "must not request chime while DND is active"
    );

    let queue = bridge.queue_state().await;
    assert!(!queue.expanded, "Card must stay collapsed under DND");
    assert_eq!(queue.alerts.len(), 1);
    assert_eq!(queue.dot_status, DotStatus::UnreadAlert);
    assert!(queue.suppression.is_suppressed);

    // User can still explicitly expand the Card from the Dot to inspect queued Alerts
    assert!(bridge.expand_card().await);
    assert!(bridge.queue_state().await.expanded);

    bridge.shutdown().await;
}

#[tokio::test]
async fn fullscreen_and_dnd_combined_suppression_transitions() {
    let bridge = start_bridge(BridgeConfig::ephemeral())
        .await
        .expect("bridge should start");
    let mut events = bridge.subscribe();
    let token = bridge.bearer_token().await;
    let client = authed_client(&token);
    let url = format!("http://{}/alerts", bridge.addr());

    // Enter full-screen mode -> suppressed
    let fs_on = bridge.set_fullscreen_active(true).await;
    assert!(fs_on.fullscreen_active);
    assert!(!fs_on.dnd_enabled);
    assert!(fs_on.is_suppressed);

    client
        .post(&url)
        .json(&json!({
            "kind": "bot_message",
            "source": "DeployBot",
            "message": "Staging deployed"
        }))
        .send()
        .await
        .expect("POST /alerts should succeed");

    let collected = drain_events(&mut events, Duration::from_millis(150)).await;
    assert!(!collected
        .iter()
        .any(|ev| matches!(ev, BridgeEvent::CardExpanded)));
    assert!(!collected
        .iter()
        .any(|ev| matches!(ev, BridgeEvent::ChimeRequested { .. })));
    assert!(!bridge.queue_state().await.expanded);
    assert_eq!(bridge.queue_state().await.alerts.len(), 1);

    // Also enable DND, then exit full-screen -> still suppressed because DND is on
    let both = bridge.set_dnd_enabled(true).await;
    assert!(both.dnd_enabled && both.fullscreen_active && both.is_suppressed);

    let fs_off = bridge.set_fullscreen_active(false).await;
    assert!(!fs_off.fullscreen_active);
    assert!(fs_off.dnd_enabled);
    assert!(fs_off.is_suppressed);

    // Clear DND -> suppression ends; subsequent Alert expands and chimes
    let cleared = bridge.set_dnd_enabled(false).await;
    assert!(!cleared.is_suppressed);
    let _ = drain_events(&mut events, Duration::from_millis(50)).await;

    client
        .post(&url)
        .json(&json!({
            "kind": "task_done",
            "source": "Codex",
            "message": "Tests green"
        }))
        .send()
        .await
        .expect("POST /alerts should succeed");

    let after_clear = drain_events(&mut events, Duration::from_millis(150)).await;
    assert!(after_clear
        .iter()
        .any(|ev| matches!(ev, BridgeEvent::CardExpanded)));
    assert!(after_clear.iter().any(|ev| matches!(
        ev,
        BridgeEvent::ChimeRequested {
            kind: AlertKind::TaskDone
        }
    )));
    assert!(bridge.queue_state().await.expanded);

    bridge.shutdown().await;
}

#[tokio::test]
async fn mute_chime_suppresses_audio_without_blocking_expansion_and_persists_across_restarts() {
    let path = temp_settings_path();
    let store = SettingsStore::new(path.clone());
    let settings = store.load_or_create().expect("settings should initialize");
    assert!(!settings.chime_muted);

    let config = BridgeConfig::ephemeral()
        .with_settings(settings)
        .with_settings_store(store.clone());
    let bridge = start_bridge(config).await.expect("bridge should start");
    let mut events = bridge.subscribe();
    let token = bridge.bearer_token().await;
    let client = authed_client(&token);
    let url = format!("http://{}/alerts", bridge.addr());

    let muted = bridge
        .set_chime_muted(true)
        .await
        .expect("muting chime should persist");
    assert!(muted.chime_muted);
    assert!(!muted.is_suppressed);

    client
        .post(&url)
        .json(&json!({
            "kind": "input_needed",
            "source": "Claude",
            "message": "Silent prompt"
        }))
        .send()
        .await
        .expect("POST /alerts should succeed");

    let collected = drain_events(&mut events, Duration::from_millis(150)).await;
    assert!(collected
        .iter()
        .any(|ev| matches!(ev, BridgeEvent::CardExpanded)));
    assert!(
        !collected
            .iter()
            .any(|ev| matches!(ev, BridgeEvent::ChimeRequested { .. })),
        "muted chime must not emit ChimeRequested"
    );

    bridge.shutdown().await;

    // Simulate restart by reloading SettingsStore and starting a fresh bridge
    let reloaded_settings = store
        .load_or_create()
        .expect("reloaded settings should exist");
    assert!(
        reloaded_settings.chime_muted,
        "chime_muted must persist across restarts"
    );

    let restarted = start_bridge(
        BridgeConfig::ephemeral()
            .with_settings(reloaded_settings)
            .with_settings_store(store),
    )
    .await
    .expect("restarted bridge should start");

    let restored_suppression = restarted.suppression_state().await;
    assert!(restored_suppression.chime_muted);
    assert!(!restored_suppression.dnd_enabled);
    assert!(!restored_suppression.fullscreen_active);
    assert!(!restored_suppression.is_suppressed);

    restarted.shutdown().await;
    let _ = std::fs::remove_file(path);
}

#[tokio::test]
async fn entering_suppression_collapses_currently_expanded_card_and_legacy_settings_default_unmuted(
) {
    let path = temp_settings_path();
    std::fs::write(
        &path,
        r#"{"bindHost":"127.0.0.1","port":19420,"bearerToken":"legacy-token-0123456789abcdef0123","allowUnauthenticatedLocalhost":false}"#,
    )
    .expect("should write legacy settings");

    let store = SettingsStore::new(path.clone());
    let loaded = store.load_or_create().expect("legacy settings should load");
    assert!(!loaded.chime_muted);

    let bridge = start_bridge(
        BridgeConfig::ephemeral()
            .with_settings(loaded)
            .with_settings_store(store),
    )
    .await
    .expect("bridge should start");
    let mut events = bridge.subscribe();
    let token = bridge.bearer_token().await;
    let client = authed_client(&token);
    let url = format!("http://{}/alerts", bridge.addr());

    client
        .post(&url)
        .json(&json!({
            "kind": "input_needed",
            "source": "Claude",
            "message": "Open card before full-screen"
        }))
        .send()
        .await
        .expect("POST /alerts should succeed");
    assert!(bridge.queue_state().await.expanded);
    let _ = drain_events(&mut events, Duration::from_millis(100)).await;

    // Entering full-screen collapses the open Card
    bridge.set_fullscreen_active(true).await;
    let collected = drain_events(&mut events, Duration::from_millis(100)).await;
    assert!(collected
        .iter()
        .any(|ev| matches!(ev, BridgeEvent::CardCollapsed)));
    assert!(!bridge.queue_state().await.expanded);
    assert_eq!(bridge.queue_state().await.alerts.len(), 1);

    bridge.shutdown().await;
    let _ = std::fs::remove_file(path);
}
