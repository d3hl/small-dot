use serde_json::json;
use small_dot_bridge::{
    start_bridge, AlertKind, BridgeConfig, BridgeEvent, DotStatus, QueueState,
    DEFAULT_AUTO_COLLAPSE_SECS, DEFAULT_BIND_ADDR,
};
use std::net::SocketAddr;
use std::time::Duration;

#[test]
fn default_bind_addr_is_localhost_19420() {
    assert_eq!(DEFAULT_BIND_ADDR, "127.0.0.1:19420");
    let config = BridgeConfig::default();
    assert_eq!(config.bind_addr, "127.0.0.1:19420".parse::<SocketAddr>().unwrap());
}

#[tokio::test]
async fn post_alert_accepts_valid_webhook_and_emits_bridge_event() {
    let bridge = start_bridge(BridgeConfig::ephemeral())
        .await
        .expect("bridge should start on an ephemeral port");
    let mut events = bridge.subscribe();
    let client = reqwest::Client::new();
    let url = format!("http://{}/alerts", bridge.addr());

    let response = client
        .post(&url)
        .json(&json!({
            "kind": "input_needed",
            "source": "Claude",
            "message": "Run database migration?",
            "choices": [
                { "id": "c1", "label": "Yes", "value": "1" },
                { "id": "c2", "label": "No", "value": "2" }
            ]
        }))
        .send()
        .await
        .expect("POST /alerts should succeed");

    assert_eq!(response.status(), reqwest::StatusCode::CREATED);

    let created: small_dot_bridge::Alert = response.json().await.expect("valid Alert JSON");
    assert_eq!(created.kind, AlertKind::InputNeeded);
    assert_eq!(created.source.name, "Claude");
    assert_eq!(created.message, "Run database migration?");
    assert_eq!(created.choices.as_ref().map(Vec::len), Some(2));

    let event = tokio::time::timeout(Duration::from_secs(2), events.recv())
        .await
        .expect("should emit event promptly")
        .expect("broadcast channel should be open");

    assert_eq!(event, BridgeEvent::AlertCreated(created.clone()));
    assert_eq!(bridge.active_alerts().await, vec![created.clone()]);

    assert!(bridge.dismiss_alert(&created.id).await);
    let dismissed = tokio::time::timeout(Duration::from_secs(2), async {
        loop {
            match events.recv().await {
                Ok(ev @ BridgeEvent::AlertDismissed { .. }) => break ev,
                Ok(_) => continue,
                Err(err) => panic!("broadcast channel closed: {err}"),
            }
        }
    })
    .await
    .expect("should emit dismiss event");
    assert_eq!(
        dismissed,
        BridgeEvent::AlertDismissed {
            alert_id: created.id
        }
    );
    assert!(bridge.active_alerts().await.is_empty());

    bridge.shutdown().await;
}

#[tokio::test]
async fn post_alert_rejects_malformed_payloads_with_400() {
    let bridge = start_bridge(BridgeConfig::ephemeral())
        .await
        .expect("bridge should start on an ephemeral port");
    let client = reqwest::Client::new();
    let url = format!("http://{}/alerts", bridge.addr());

    // Invalid JSON syntax
    let bad_json = client
        .post(&url)
        .header("content-type", "application/json")
        .body("{not valid json")
        .send()
        .await
        .unwrap();
    assert_eq!(bad_json.status(), reqwest::StatusCode::BAD_REQUEST);

    // Unknown Alert Kind
    let bad_kind = client
        .post(&url)
        .json(&json!({
            "kind": "notification",
            "source": "Bot",
            "message": "Hello"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(bad_kind.status(), reqwest::StatusCode::BAD_REQUEST);

    // Blank message
    let blank_message = client
        .post(&url)
        .json(&json!({
            "kind": "bot_message",
            "source": "CI Bot",
            "message": "   "
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(blank_message.status(), reqwest::StatusCode::BAD_REQUEST);

    assert!(bridge.active_alerts().await.is_empty());

    bridge.shutdown().await;
}

#[tokio::test]
async fn alert_queue_prioritizes_input_needed_ahead_of_informational_alerts_newest_first() {
    let bridge = start_bridge(BridgeConfig::ephemeral())
        .await
        .expect("bridge should start on an ephemeral port");
    let client = reqwest::Client::new();
    let url = format!("http://{}/alerts", bridge.addr());

    let payloads = [
        ("bot_message", "Bot 1", "First bot message"),
        ("task_done", "Builder 1", "First task done"),
        ("input_needed", "Claude 1", "First question?"),
        ("bot_message", "Bot 2", "Second bot message"),
        ("input_needed", "Claude 2", "Second question?"),
    ];

    for (kind, source, message) in payloads {
        let resp = client
            .post(&url)
            .json(&json!({
                "kind": kind,
                "source": source,
                "message": message,
            }))
            .send()
            .await
            .expect("POST /alerts should succeed");
        assert_eq!(resp.status(), reqwest::StatusCode::CREATED);
    }

    let alerts = bridge.active_alerts().await;
    let ordered_messages: Vec<&str> = alerts.iter().map(|a| a.message.as_str()).collect();
    assert_eq!(
        ordered_messages,
        vec![
            "Second question?",
            "First question?",
            "Second bot message",
            "First task done",
            "First bot message",
        ]
    );

    bridge.shutdown().await;
}

#[tokio::test]
async fn informational_alerts_auto_collapse_leaving_unread_cue_and_can_reexpand() {
    assert_eq!(DEFAULT_AUTO_COLLAPSE_SECS, 8);
    let bridge =
        start_bridge(BridgeConfig::ephemeral().with_auto_collapse(Duration::from_millis(80)))
            .await
            .expect("bridge should start");
    let mut events = bridge.subscribe();
    let client = reqwest::Client::new();
    let url = format!("http://{}/alerts", bridge.addr());

    let resp = client
        .post(&url)
        .json(&json!({
            "kind": "task_done",
            "source": "Builder",
            "message": "Build finished"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), reqwest::StatusCode::CREATED);

    let state = bridge.queue_state().await;
    assert!(state.expanded);
    assert_eq!(state.dot_status, DotStatus::UnreadAlert);
    assert_eq!(state.alerts.len(), 1);

    // Wait for auto-collapse event
    let collapsed = tokio::time::timeout(Duration::from_millis(500), async {
        loop {
            match events.recv().await {
                Ok(BridgeEvent::CardCollapsed) => break true,
                Ok(_) => continue,
                Err(_) => break false,
            }
        }
    })
    .await
    .expect("should auto-collapse within timeout");
    assert!(collapsed);

    let after = bridge.queue_state().await;
    assert!(!after.expanded);
    assert_eq!(after.dot_status, DotStatus::UnreadAlert);
    assert_eq!(after.alerts.len(), 1);

    // Re-expanding restores the Card to expanded
    assert!(bridge.expand_card().await);
    let reopened = bridge.queue_state().await;
    assert!(reopened.expanded);
    assert_eq!(reopened.alerts.len(), 1);

    bridge.shutdown().await;
}

#[tokio::test]
async fn input_needed_alerts_stay_sticky_until_dismissed() {
    let bridge =
        start_bridge(BridgeConfig::ephemeral().with_auto_collapse(Duration::from_millis(60)))
            .await
            .expect("bridge should start");
    let client = reqwest::Client::new();
    let url = format!("http://{}/alerts", bridge.addr());

    // Push an informational alert and an input_needed alert
    client
        .post(&url)
        .json(&json!({
            "kind": "bot_message",
            "source": "CI Bot",
            "message": "Preview ready"
        }))
        .send()
        .await
        .unwrap();

    let sticky_alert: small_dot_bridge::Alert = client
        .post(&url)
        .json(&json!({
            "kind": "input_needed",
            "source": "Claude",
            "message": "Approve schema change?"
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();

    // Sleep longer than auto-collapse duration: Card must remain expanded (sticky)
    tokio::time::sleep(Duration::from_millis(140)).await;
    let state = bridge.queue_state().await;
    assert!(state.expanded);
    assert_eq!(state.alerts[0].id, sticky_alert.id);

    // Dismiss the input_needed alert; the remaining bot_message should now auto-collapse
    assert!(bridge.dismiss_alert(&sticky_alert.id).await);
    assert!(bridge.queue_state().await.expanded);

    tokio::time::sleep(Duration::from_millis(140)).await;
    let after = bridge.queue_state().await;
    assert!(!after.expanded);
    assert_eq!(after.dot_status, DotStatus::UnreadAlert);
    assert_eq!(after.alerts.len(), 1);

    bridge.shutdown().await;
}

#[tokio::test]
async fn ambient_dot_status_reflects_idle_working_and_unread_alert_states() {
    let bridge = start_bridge(BridgeConfig::ephemeral())
        .await
        .expect("bridge should start");
    let client = reqwest::Client::new();
    let base = format!("http://{}", bridge.addr());

    // Initially idle
    let initial: QueueState = client
        .get(format!("{base}/state"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(initial.dot_status, DotStatus::Idle);
    assert_eq!(initial.working_count, 0);
    assert!(!initial.expanded);

    // Agent starts working -> Working
    let act_resp = client
        .post(format!("{base}/activity"))
        .json(&json!({ "sourceId": "agent-1", "working": true }))
        .send()
        .await
        .unwrap();
    assert_eq!(act_resp.status(), reqwest::StatusCode::OK);
    let working_state = bridge.queue_state().await;
    assert_eq!(working_state.dot_status, DotStatus::Working);
    assert_eq!(working_state.working_count, 1);

    // Alert arrives -> UnreadAlert takes precedence over Working
    let created: small_dot_bridge::Alert = client
        .post(format!("{base}/alerts"))
        .json(&json!({
            "kind": "task_done",
            "source": "Agent 1",
            "message": "Tests passed"
        }))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    assert_eq!(bridge.queue_state().await.dot_status, DotStatus::UnreadAlert);

    // Dismiss alert while agent is still working -> back to Working
    assert!(bridge.dismiss_alert(&created.id).await);
    assert_eq!(bridge.queue_state().await.dot_status, DotStatus::Working);

    // Agent finishes working -> back to Idle
    client
        .post(format!("{base}/activity"))
        .json(&json!({ "sourceId": "agent-1", "working": false }))
        .send()
        .await
        .unwrap();
    let final_state = bridge.queue_state().await;
    assert_eq!(final_state.dot_status, DotStatus::Idle);
    assert_eq!(final_state.working_count, 0);

    bridge.shutdown().await;
}
