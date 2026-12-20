use futures_util::{SinkExt, StreamExt};
use serde_json::json;
use small_dot_bridge::{
    start_bridge, AlertKind, BridgeConfig, BridgeEvent, DotStatus, Reply,
    WorkingStatus, WsEnvelope, DEFAULT_AUTO_COLLAPSE_SECS, DEFAULT_BIND_ADDR,
};
use std::net::SocketAddr;
use std::time::Duration;
use tokio::sync::broadcast;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::header::{HeaderValue, AUTHORIZATION};
use tokio_tungstenite::tungstenite::Message;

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

async fn connect_authed_ws(
    addr: SocketAddr,
    token: &str,
) -> tokio_tungstenite::WebSocketStream<
    tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>,
> {
    let mut req = format!("ws://{addr}/ws").into_client_request().unwrap();
    req.headers_mut().insert(
        AUTHORIZATION,
        HeaderValue::from_str(&format!("Bearer {token}")).unwrap(),
    );
    let (stream, _) = tokio_tungstenite::connect_async(req)
        .await
        .expect("WebSocket client should connect to /ws");
    stream
}

async fn recv_matching(
    events: &mut broadcast::Receiver<BridgeEvent>,
    timeout: Duration,
    predicate: impl Fn(&BridgeEvent) -> bool,
) -> BridgeEvent {
    tokio::time::timeout(timeout, async {
        loop {
            match events.recv().await {
                Ok(ev) if predicate(&ev) => break ev,
                Ok(_) => continue,
                Err(err) => panic!("broadcast channel closed: {err}"),
            }
        }
    })
    .await
    .expect("should emit matching BridgeEvent within timeout")
}

#[test]
fn default_bind_addr_is_localhost_19420() {
    assert_eq!(DEFAULT_BIND_ADDR, "127.0.0.1:19420");
    let config = BridgeConfig::default();
    assert_eq!(
        config.bind_addr,
        "127.0.0.1:19420".parse::<SocketAddr>().unwrap()
    );
}

#[tokio::test]
async fn post_alert_accepts_valid_webhook_and_emits_bridge_event() {
    let bridge = start_bridge(BridgeConfig::ephemeral())
        .await
        .expect("bridge should start on an ephemeral port");
    let mut events = bridge.subscribe();
    let token = bridge.bearer_token().await;
    let client = authed_client(&token);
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

    let event = recv_matching(&mut events, Duration::from_secs(2), |ev| {
        matches!(ev, BridgeEvent::AlertCreated(_))
    })
    .await;

    assert_eq!(event, BridgeEvent::AlertCreated(created.clone()));
    assert_eq!(bridge.active_alerts().await, vec![created.clone()]);

    assert!(bridge.dismiss_alert(&created.id).await);
    let dismissed = recv_matching(&mut events, Duration::from_secs(2), |ev| {
        matches!(ev, BridgeEvent::AlertDismissed { .. })
    })
    .await;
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
    let token = bridge.bearer_token().await;
    let client = authed_client(&token);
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
    let token = bridge.bearer_token().await;
    let client = authed_client(&token);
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
    let token = bridge.bearer_token().await;
    let client = authed_client(&token);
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
    let collapsed = recv_matching(&mut events, Duration::from_millis(500), |ev| {
        matches!(ev, BridgeEvent::CardCollapsed)
    })
    .await;
    assert_eq!(collapsed, BridgeEvent::CardCollapsed);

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
    let token = bridge.bearer_token().await;
    let client = authed_client(&token);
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
    let mut events = bridge.subscribe();
    let token = bridge.bearer_token().await;
    let client = authed_client(&token);
    let base = format!("http://{}", bridge.addr());
    let mut ws_stream = connect_authed_ws(bridge.addr(), &token).await;

    // Initially idle
    let initial = bridge.queue_state().await;
    assert_eq!(initial.dot_status, DotStatus::Idle);
    assert_eq!(initial.working_count, 0);
    assert!(!initial.expanded);

    // Agent starts working over /ws -> Working
    ws_stream
        .send(Message::Text(
            json!({ "type": "agent.activity", "sourceId": "agent-1", "working": true })
                .to_string()
                .into(),
        ))
        .await
        .unwrap();
    let _ = recv_matching(&mut events, Duration::from_secs(2), |ev| {
        matches!(ev, BridgeEvent::WorkingStatusChanged(w) if w.working)
    })
    .await;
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

    // Agent finishes working over /ws -> back to Idle
    ws_stream
        .send(Message::Text(
            json!({ "type": "agent.activity", "sourceId": "agent-1", "working": false })
                .to_string()
                .into(),
        ))
        .await
        .unwrap();
    let _ = recv_matching(&mut events, Duration::from_secs(2), |ev| {
        matches!(ev, BridgeEvent::WorkingStatusChanged(w) if !w.working)
    })
    .await;
    let final_state = bridge.queue_state().await;
    assert_eq!(final_state.dot_status, DotStatus::Idle);
    assert_eq!(final_state.working_count, 0);

    ws_stream.close(None).await.unwrap();
    bridge.shutdown().await;
}

#[tokio::test]
async fn websocket_source_pushes_alert_with_choices_and_updates_working_status() {
    let bridge = start_bridge(BridgeConfig::ephemeral())
        .await
        .expect("bridge should start on an ephemeral port");
    let mut events = bridge.subscribe();
    let token = bridge.bearer_token().await;
    let mut ws_stream = connect_authed_ws(bridge.addr(), &token).await;

    // Source reports working status -> updates both WorkingStatus and DotStatus::Working
    ws_stream
        .send(Message::Text(
            json!({
                "type": "agent.activity",
                "sourceId": "orca:claude-1",
                "working": true,
                "workspaceId": "ws-1"
            })
            .to_string()
            .into(),
        ))
        .await
        .unwrap();

    let working_event = recv_matching(&mut events, Duration::from_secs(2), |ev| {
        matches!(ev, BridgeEvent::WorkingStatusChanged(_))
    })
    .await;
    assert_eq!(
        working_event,
        BridgeEvent::WorkingStatusChanged(WorkingStatus {
            working: true,
            working_source_ids: vec!["orca:claude-1".to_string()],
        })
    );
    assert_eq!(
        bridge.working_status().await,
        WorkingStatus {
            working: true,
            working_source_ids: vec!["orca:claude-1".to_string()],
        }
    );
    assert_eq!(bridge.queue_state().await.dot_status, DotStatus::Working);
    assert_eq!(bridge.queue_state().await.working_count, 1);

    // Source pushes an Alert with quick choices
    ws_stream
        .send(Message::Text(
            json!({
                "type": "alert.created",
                "alert": {
                    "id": "ws-alert-1",
                    "kind": "input_needed",
                    "source": {
                        "id": "orca:claude-1",
                        "name": "Claude",
                        "kind": "orca_agent",
                        "workspaceId": "ws-1",
                        "terminalId": "term-1"
                    },
                    "message": "Deploy to staging?",
                    "choices": [
                        { "id": "c1", "label": "Deploy", "value": "1" },
                        { "id": "c2", "label": "Cancel", "value": "2" }
                    ],
                    "createdAt": "2026-12-20T09:00:00Z"
                }
            })
            .to_string()
            .into(),
        ))
        .await
        .unwrap();

    let alert_event = recv_matching(&mut events, Duration::from_secs(2), |ev| {
        matches!(ev, BridgeEvent::AlertCreated(_))
    })
    .await;
    match alert_event {
        BridgeEvent::AlertCreated(alert) => {
            assert_eq!(alert.id, "ws-alert-1");
            assert_eq!(alert.kind, AlertKind::InputNeeded);
            assert_eq!(alert.source.name, "Claude");
            assert_eq!(alert.choices.as_ref().map(Vec::len), Some(2));
        }
        other => panic!("expected AlertCreated, got {other:?}"),
    }
    assert_eq!(bridge.active_alerts().await.len(), 1);
    assert_eq!(bridge.queue_state().await.dot_status, DotStatus::UnreadAlert);

    // Closing the WebSocket session clears its ambient working status
    ws_stream.close(None).await.unwrap();

    let idle_event = recv_matching(&mut events, Duration::from_secs(2), |ev| {
        matches!(ev, BridgeEvent::WorkingStatusChanged(_))
    })
    .await;
    assert_eq!(
        idle_event,
        BridgeEvent::WorkingStatusChanged(WorkingStatus {
            working: false,
            working_source_ids: vec![],
        })
    );
    assert!(!bridge.working_status().await.working);
    assert_eq!(bridge.queue_state().await.working_count, 0);

    bridge.shutdown().await;
}

#[tokio::test]
async fn submit_reply_routes_over_websocket_and_resolves_alert_on_ack() {
    let bridge = start_bridge(BridgeConfig::ephemeral())
        .await
        .expect("bridge should start on an ephemeral port");
    let mut events = bridge.subscribe();
    let token = bridge.bearer_token().await;
    let mut ws_stream = connect_authed_ws(bridge.addr(), &token).await;

    ws_stream
        .send(Message::Text(
            json!({
                "type": "alert.created",
                "alert": {
                    "id": "ws-alert-reply",
                    "kind": "input_needed",
                    "source": {
                        "id": "orca:claude-2",
                        "name": "Claude",
                        "kind": "orca_agent",
                        "terminalId": "term-2"
                    },
                    "message": "Run tests now?",
                    "choices": [
                        { "id": "c1", "label": "Yes", "value": "1" },
                        { "id": "c2", "label": "No", "value": "2" }
                    ],
                    "createdAt": "2026-12-20T09:05:00Z"
                }
            })
            .to_string()
            .into(),
        ))
        .await
        .unwrap();

    let _ = recv_matching(&mut events, Duration::from_secs(2), |ev| {
        matches!(ev, BridgeEvent::AlertCreated(_))
    })
    .await;

    let reply = Reply {
        alert_id: "ws-alert-reply".to_string(),
        text: "1".to_string(),
        choice_id: Some("c1".to_string()),
    };

    let (submit_result, received_frame) = tokio::join!(
        bridge.submit_reply(reply.clone()),
        async {
            let msg = tokio::time::timeout(Duration::from_secs(2), ws_stream.next())
                .await
                .expect("WS client should receive reply.send promptly")
                .expect("WS stream should remain open")
                .expect("WS frame should be valid");
            let text = msg.into_text().expect("expected text frame");
            let envelope: WsEnvelope = serde_json::from_str(&text).expect("valid WsEnvelope");

            ws_stream
                .send(Message::Text(
                    json!({
                        "type": "reply.ack",
                        "alertId": "ws-alert-reply",
                        "ok": true
                    })
                    .to_string()
                    .into(),
                ))
                .await
                .unwrap();

            envelope
        }
    );

    assert_eq!(received_frame, WsEnvelope::ReplySend { reply });
    assert_eq!(submit_result, Ok(()));

    let dismissed = recv_matching(&mut events, Duration::from_secs(2), |ev| {
        matches!(ev, BridgeEvent::AlertDismissed { .. })
    })
    .await;
    assert_eq!(
        dismissed,
        BridgeEvent::AlertDismissed {
            alert_id: "ws-alert-reply".to_string()
        }
    );
    assert!(bridge.active_alerts().await.is_empty());

    bridge.shutdown().await;
}

#[tokio::test]
async fn submit_reply_returns_error_and_preserves_alert_when_source_disconnects_or_rejects() {
    let bridge = start_bridge(BridgeConfig::ephemeral())
        .await
        .expect("bridge should start on an ephemeral port");
    let mut events = bridge.subscribe();
    let token = bridge.bearer_token().await;
    let mut ws_stream = connect_authed_ws(bridge.addr(), &token).await;

    ws_stream
        .send(Message::Text(
            json!({
                "type": "alert.created",
                "alert": {
                    "id": "ws-alert-err",
                    "kind": "input_needed",
                    "source": {
                        "id": "orca:claude-err",
                        "name": "Claude",
                        "kind": "orca_agent",
                        "terminalId": "term-err"
                    },
                    "message": "Continue with force push?",
                    "createdAt": "2026-12-20T09:10:00Z"
                }
            })
            .to_string()
            .into(),
        ))
        .await
        .unwrap();

    let _ = recv_matching(&mut events, Duration::from_secs(2), |ev| {
        matches!(ev, BridgeEvent::AlertCreated(_))
    })
    .await;

    // Case 1: Source rejects the Reply
    let (rejected_result, _) = tokio::join!(
        bridge.submit_reply(Reply {
            alert_id: "ws-alert-err".to_string(),
            text: "yes".to_string(),
            choice_id: None,
        }),
        async {
            let _ = tokio::time::timeout(Duration::from_secs(2), ws_stream.next())
                .await
                .expect("WS client should receive reply.send")
                .unwrap()
                .unwrap();
            ws_stream
                .send(Message::Text(
                    json!({
                        "type": "reply.ack",
                        "alertId": "ws-alert-err",
                        "ok": false,
                        "error": "Terminal closed"
                    })
                    .to_string()
                    .into(),
                ))
                .await
                .unwrap();
        }
    );

    assert_eq!(rejected_result, Err("Terminal closed".to_string()));
    assert_eq!(bridge.active_alerts().await.len(), 1);

    // Case 2: Source disconnects before next Reply attempt
    ws_stream.close(None).await.unwrap();
    drop(ws_stream);
    // Allow server read loop to observe close
    tokio::time::sleep(Duration::from_millis(50)).await;

    let disconnected_result = bridge
        .submit_reply(Reply {
            alert_id: "ws-alert-err".to_string(),
            text: "retry".to_string(),
            choice_id: None,
        })
        .await;

    let err = disconnected_result.expect_err("reply to disconnected source must fail");
    assert!(
        err.to_lowercase().contains("disconnected"),
        "expected disconnected error, got: {err}"
    );
    // Alert must remain active (not silently dropped)
    assert_eq!(bridge.active_alerts().await.len(), 1);

    bridge.shutdown().await;
}

#[tokio::test]
async fn jump_to_alert_routes_jump_request_over_websocket_and_errors_when_disconnected() {
    let bridge = start_bridge(BridgeConfig::ephemeral())
        .await
        .expect("bridge should start on an ephemeral port");
    let mut events = bridge.subscribe();
    let token = bridge.bearer_token().await;
    let mut ws_stream = connect_authed_ws(bridge.addr(), &token).await;

    ws_stream
        .send(Message::Text(
            json!({
                "type": "alert.created",
                "alert": {
                    "id": "ws-alert-jump",
                    "kind": "input_needed",
                    "source": {
                        "id": "orca:claude-jump",
                        "name": "Claude",
                        "kind": "orca_agent",
                        "workspaceId": "ws-99",
                        "terminalId": "term-99"
                    },
                    "message": "Review diff?",
                    "createdAt": "2026-12-20T09:15:00Z"
                }
            })
            .to_string()
            .into(),
        ))
        .await
        .unwrap();

    let _ = recv_matching(&mut events, Duration::from_secs(2), |ev| {
        matches!(ev, BridgeEvent::AlertCreated(_))
    })
    .await;

    bridge
        .jump_to_alert("ws-alert-jump")
        .await
        .expect("jump_to_alert should succeed while Source is connected");

    let msg = tokio::time::timeout(Duration::from_secs(2), ws_stream.next())
        .await
        .expect("WS client should receive jump.request")
        .unwrap()
        .unwrap();
    let envelope: WsEnvelope = serde_json::from_str(&msg.into_text().unwrap()).unwrap();
    match envelope {
        WsEnvelope::JumpRequest { alert_id, source } => {
            assert_eq!(alert_id, "ws-alert-jump");
            assert_eq!(source.workspace_id.as_deref(), Some("ws-99"));
            assert_eq!(source.terminal_id.as_deref(), Some("term-99"));
        }
        other => panic!("expected JumpRequest, got {other:?}"),
    }

    // Also verify ping/pong heartbeat
    ws_stream
        .send(Message::Text(
            json!({ "type": "ping", "ts": 12345 }).to_string().into(),
        ))
        .await
        .unwrap();
    let pong_msg = tokio::time::timeout(Duration::from_secs(2), ws_stream.next())
        .await
        .expect("WS client should receive pong")
        .unwrap()
        .unwrap();
    let pong: WsEnvelope = serde_json::from_str(&pong_msg.into_text().unwrap()).unwrap();
    assert_eq!(pong, WsEnvelope::Pong { ts: 12345 });

    // Disconnect and verify jump_to_alert surfaces an error
    ws_stream.close(None).await.unwrap();
    drop(ws_stream);
    tokio::time::sleep(Duration::from_millis(50)).await;

    let err = bridge
        .jump_to_alert("ws-alert-jump")
        .await
        .expect_err("jump_to_alert should fail when Source disconnected");
    assert!(err.to_lowercase().contains("disconnected"));

    bridge.shutdown().await;
}
