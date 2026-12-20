use axum::body::Body;
use axum::extract::ConnectInfo;
use axum::http::{header, Request, StatusCode};
use futures_util::{SinkExt, StreamExt};
use serde_json::json;
use small_dot_bridge::{
    start_bridge, BridgeConfig, BridgeSettings, BridgeSettingsUpdate, SettingsStore,
    DEFAULT_BIND_HOST, DEFAULT_BIND_PORT,
};
use std::net::SocketAddr;
use std::time::Duration;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::tungstenite::http::HeaderValue;
use tokio_tungstenite::tungstenite::Message;
use tower::ServiceExt;
use uuid::Uuid;

fn temp_settings_path() -> std::path::PathBuf {
    std::env::temp_dir().join(format!("small-dot-settings-{}.json", Uuid::new_v4()))
}

#[test]
fn settings_store_auto_generates_and_persists_random_bearer_token_on_first_launch() {
    let path = temp_settings_path();
    let store = SettingsStore::new(path.clone());

    let first = store
        .load_or_create()
        .expect("first launch should generate and persist settings");
    assert_eq!(first.bind_host, DEFAULT_BIND_HOST);
    assert_eq!(first.port, DEFAULT_BIND_PORT);
    assert!(!first.allow_unauthenticated_localhost);
    assert!(
        first.bearer_token.len() >= 32,
        "generated bearer token should have strong entropy, got len {}",
        first.bearer_token.len()
    );
    assert!(path.exists(), "settings file must be persisted on disk");

    // Second load returns the exact same persisted token and settings
    let second = store
        .load_or_create()
        .expect("subsequent launch should reload persisted settings");
    assert_eq!(second, first);

    // Another fresh store generates a distinct random token
    let other_path = temp_settings_path();
    let other = SettingsStore::new(other_path.clone())
        .load_or_create()
        .expect("other store should generate settings");
    assert_ne!(other.bearer_token, first.bearer_token);

    let _ = std::fs::remove_file(path);
    let _ = std::fs::remove_file(other_path);
}

#[test]
fn settings_validation_accepts_valid_hosts_and_rejects_invalid_host_or_port() {
    let valid = BridgeSettingsUpdate {
        bind_host: "0.0.0.0".to_string(),
        port: 19420,
        allow_unauthenticated_localhost: true,
    };
    let normalized = valid
        .validate_and_normalize()
        .expect("0.0.0.0:19420 should be valid");
    assert_eq!(normalized.bind_host, "0.0.0.0");
    assert_eq!(normalized.port, 19420);
    assert!(normalized.allow_unauthenticated_localhost);

    let bad_host = BridgeSettingsUpdate {
        bind_host: "not-an-ip".to_string(),
        port: 19420,
        allow_unauthenticated_localhost: false,
    };
    assert!(bad_host.validate_and_normalize().is_err());

    let bad_port = BridgeSettingsUpdate {
        bind_host: "127.0.0.1".to_string(),
        port: 0,
        allow_unauthenticated_localhost: false,
    };
    assert!(bad_port.validate_and_normalize().is_err());
}

#[tokio::test]
async fn non_loopback_http_and_websocket_requests_require_valid_bearer_token() {
    let settings = BridgeSettings {
        bind_host: "0.0.0.0".to_string(),
        port: 0,
        bearer_token: "test-secret-token-0123456789abcdef".to_string(),
        // Even with allow_unauthenticated_localhost enabled, non-loopback MUST require bearer auth.
        allow_unauthenticated_localhost: true,
        chime_muted: false,
    };
    let bridge = start_bridge(BridgeConfig::ephemeral().with_settings(settings))
        .await
        .expect("bridge should start");

    let remote_peer: SocketAddr = "100.64.0.12:54321".parse().unwrap();
    let app = bridge.router();

    // 1. Non-loopback POST /alerts without Authorization header -> 401
    let mut req_no_auth = Request::builder()
        .method("POST")
        .uri("/alerts")
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(
            json!({
                "kind": "bot_message",
                "source": "Remote Bot",
                "message": "Unauthorized alert"
            })
            .to_string(),
        ))
        .unwrap();
    req_no_auth
        .extensions_mut()
        .insert(ConnectInfo(remote_peer));
    let resp = app.clone().oneshot(req_no_auth).await.unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);

    // 2. Non-loopback POST /alerts with wrong bearer token -> 401
    let mut req_bad_auth = Request::builder()
        .method("POST")
        .uri("/alerts")
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::AUTHORIZATION, "Bearer wrong-token")
        .body(Body::from(
            json!({
                "kind": "bot_message",
                "source": "Remote Bot",
                "message": "Wrong token"
            })
            .to_string(),
        ))
        .unwrap();
    req_bad_auth
        .extensions_mut()
        .insert(ConnectInfo(remote_peer));
    let resp = app.clone().oneshot(req_bad_auth).await.unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);

    // 3. Non-loopback GET /ws without Authorization header -> 401 (before WS upgrade)
    let mut ws_no_auth = Request::builder()
        .method("GET")
        .uri("/ws")
        .header(header::CONNECTION, "upgrade")
        .header(header::UPGRADE, "websocket")
        .header("sec-websocket-version", "13")
        .header("sec-websocket-key", "dGhlIHNhbXBsZSBub25jZQ==")
        .body(Body::empty())
        .unwrap();
    ws_no_auth.extensions_mut().insert(ConnectInfo(remote_peer));
    let resp = app.clone().oneshot(ws_no_auth).await.unwrap();
    assert_eq!(resp.status(), StatusCode::UNAUTHORIZED);

    // 4. Non-loopback POST /alerts WITH valid Authorization: Bearer <token> -> 201 Created
    let mut req_valid_auth = Request::builder()
        .method("POST")
        .uri("/alerts")
        .header(header::CONTENT_TYPE, "application/json")
        .header(
            header::AUTHORIZATION,
            "Bearer test-secret-token-0123456789abcdef",
        )
        .body(Body::from(
            json!({
                "kind": "bot_message",
                "source": "Remote Bot",
                "message": "Authorized alert"
            })
            .to_string(),
        ))
        .unwrap();
    req_valid_auth
        .extensions_mut()
        .insert(ConnectInfo(remote_peer));
    let resp = app.clone().oneshot(req_valid_auth).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CREATED);

    assert_eq!(bridge.active_alerts().await.len(), 1);
    assert_eq!(bridge.active_alerts().await[0].message, "Authorized alert");

    bridge.shutdown().await;
}

#[tokio::test]
async fn loopback_enforces_bearer_token_and_optionally_allows_unauthenticated_post_alerts() {
    let path = temp_settings_path();
    let store = SettingsStore::new(path.clone());
    let settings = store.load_or_create().expect("should create settings");
    assert!(!settings.allow_unauthenticated_localhost);

    let bridge = start_bridge(
        BridgeConfig::ephemeral()
            .with_settings(settings.clone())
            .with_settings_store(store),
    )
    .await
    .expect("bridge should start");

    let client = reqwest::Client::new();
    let base = format!("http://{}", bridge.addr());
    let ws_url = format!("ws://{}/ws", bridge.addr());

    // Toggle OFF: unauthenticated loopback POST /alerts is rejected with 401
    let unauth_resp = client
        .post(format!("{base}/alerts"))
        .json(&json!({
            "kind": "bot_message",
            "source": "Local Script",
            "message": "Blocked when toggle is off"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(unauth_resp.status(), reqwest::StatusCode::UNAUTHORIZED);

    // Toggle OFF: bearer-authenticated loopback POST /alerts succeeds
    let auth_resp = client
        .post(format!("{base}/alerts"))
        .bearer_auth(&settings.bearer_token)
        .json(&json!({
            "kind": "bot_message",
            "source": "Local Script",
            "message": "Allowed with bearer token"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(auth_resp.status(), reqwest::StatusCode::CREATED);

    // Toggle OFF: unauthenticated WS upgrade is rejected with 401
    let ws_err = tokio_tungstenite::connect_async(&ws_url)
        .await
        .expect_err("unauthenticated WS connection must be rejected");
    assert!(
        ws_err.to_string().contains("401"),
        "expected 401 Unauthorized on WS handshake, got: {ws_err}"
    );

    // Toggle ON: enable allow_unauthenticated_localhost live
    let updated = bridge
        .update_settings(BridgeSettingsUpdate {
            bind_host: settings.bind_host.clone(),
            port: settings.port,
            allow_unauthenticated_localhost: true,
        })
        .await
        .expect("updating settings should succeed");
    assert!(updated.allow_unauthenticated_localhost);

    // Now unauthenticated loopback POST /alerts succeeds with 201
    let unauth_allowed = client
        .post(format!("{base}/alerts"))
        .json(&json!({
            "kind": "task_done",
            "source": "Local Script",
            "message": "Allowed when localhost toggle is on"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(unauth_allowed.status(), reqwest::StatusCode::CREATED);

    // Unauthenticated WS on loopback is STILL rejected with 401 even when localhost webhook toggle is on
    let ws_still_err = tokio_tungstenite::connect_async(&ws_url)
        .await
        .expect_err("unauthenticated WS must remain rejected");
    assert!(ws_still_err.to_string().contains("401"));

    // Authenticated WS on loopback succeeds
    let mut ws_req = ws_url.into_client_request().unwrap();
    ws_req.headers_mut().insert(
        header::AUTHORIZATION,
        HeaderValue::from_str(&format!("Bearer {}", settings.bearer_token)).unwrap(),
    );
    let (mut ws_stream, _) = tokio_tungstenite::connect_async(ws_req)
        .await
        .expect("authenticated WS connection should succeed");

    ws_stream
        .send(Message::Text(
            json!({ "type": "ping", "ts": 777 }).to_string().into(),
        ))
        .await
        .unwrap();
    let pong = tokio::time::timeout(Duration::from_secs(2), ws_stream.next())
        .await
        .expect("should receive pong")
        .unwrap()
        .unwrap();
    assert!(pong.into_text().unwrap().contains("777"));

    ws_stream.close(None).await.unwrap();
    bridge.shutdown().await;
    let _ = std::fs::remove_file(path);
}

#[tokio::test]
async fn rotating_bearer_token_immediately_invalidates_old_token_and_persists_new_token() {
    let path = temp_settings_path();
    let store = SettingsStore::new(path.clone());
    let initial = store.load_or_create().expect("should create settings");

    let bridge = start_bridge(
        BridgeConfig::ephemeral()
            .with_settings(initial.clone())
            .with_settings_store(store.clone()),
    )
    .await
    .expect("bridge should start");

    let client = reqwest::Client::new();
    let base = format!("http://{}", bridge.addr());
    let ws_url = format!("ws://{}/ws", bridge.addr());

    // Initial token works on HTTP and WS
    let ok_before = client
        .post(format!("{base}/alerts"))
        .bearer_auth(&initial.bearer_token)
        .json(&json!({
            "kind": "bot_message",
            "source": "Auth Check",
            "message": "Before rotation"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(ok_before.status(), reqwest::StatusCode::CREATED);

    let mut active_ws_req = ws_url.clone().into_client_request().unwrap();
    active_ws_req.headers_mut().insert(
        header::AUTHORIZATION,
        HeaderValue::from_str(&format!("Bearer {}", initial.bearer_token)).unwrap(),
    );
    let (mut active_ws, _) = tokio_tungstenite::connect_async(active_ws_req)
        .await
        .expect("initial token must be accepted on WS");

    // Verify active WS is healthy before rotation
    active_ws
        .send(Message::Text(
            json!({ "type": "ping", "ts": 101 }).to_string().into(),
        ))
        .await
        .unwrap();
    let pong = tokio::time::timeout(Duration::from_secs(2), active_ws.next())
        .await
        .expect("should receive pong before rotation")
        .expect("stream open")
        .expect("valid frame");
    assert!(pong.into_text().unwrap().contains("101"));

    // Rotate bearer token live
    let rotated = bridge
        .rotate_bearer_token()
        .await
        .expect("token rotation should succeed");
    assert_ne!(rotated.bearer_token, initial.bearer_token);
    assert!(rotated.bearer_token.len() >= 32);

    // Active WS client connected with the revoked token must be disconnected promptly
    let disconnect_result = tokio::time::timeout(Duration::from_secs(2), async {
        loop {
            match active_ws.next().await {
                None => break true,
                Some(Ok(Message::Close(_))) => break true,
                Some(Err(_)) => break true,
                Some(Ok(_)) => continue,
            }
        }
    })
    .await
    .expect("active WS client must be disconnected upon rotate_bearer_token()");
    assert!(disconnect_result);

    // Persisted on disk
    let reloaded = store.load_or_create().expect("should reload rotated token");
    assert_eq!(reloaded.bearer_token, rotated.bearer_token);

    // Old token is immediately rejected on HTTP and WS
    let old_http = client
        .post(format!("{base}/alerts"))
        .bearer_auth(&initial.bearer_token)
        .json(&json!({
            "kind": "bot_message",
            "source": "Auth Check",
            "message": "After rotation with old token"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(old_http.status(), reqwest::StatusCode::UNAUTHORIZED);

    let mut old_ws_req = ws_url.clone().into_client_request().unwrap();
    old_ws_req.headers_mut().insert(
        header::AUTHORIZATION,
        HeaderValue::from_str(&format!("Bearer {}", initial.bearer_token)).unwrap(),
    );
    let old_ws_err = tokio_tungstenite::connect_async(old_ws_req)
        .await
        .expect_err("old token must be rejected on WS");
    assert!(old_ws_err.to_string().contains("401"));

    // New token is immediately accepted on HTTP and WS
    let new_http = client
        .post(format!("{base}/alerts"))
        .bearer_auth(&rotated.bearer_token)
        .json(&json!({
            "kind": "bot_message",
            "source": "Auth Check",
            "message": "After rotation with new token"
        }))
        .send()
        .await
        .unwrap();
    assert_eq!(new_http.status(), reqwest::StatusCode::CREATED);

    let mut new_ws_req = ws_url.into_client_request().unwrap();
    new_ws_req.headers_mut().insert(
        header::AUTHORIZATION,
        HeaderValue::from_str(&format!("Bearer {}", rotated.bearer_token)).unwrap(),
    );
    let (mut ws_stream, _) = tokio_tungstenite::connect_async(new_ws_req)
        .await
        .expect("new rotated token must be accepted on WS");
    ws_stream.close(None).await.unwrap();

    bridge.shutdown().await;
    let _ = std::fs::remove_file(path);
}
