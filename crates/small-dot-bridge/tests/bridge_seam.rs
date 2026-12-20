use serde_json::json;
use small_dot_bridge::{start_bridge, AlertKind, BridgeConfig, BridgeEvent, DEFAULT_BIND_ADDR};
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
    let dismissed = tokio::time::timeout(Duration::from_secs(2), events.recv())
        .await
        .expect("should emit dismiss event")
        .expect("broadcast channel should be open");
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
