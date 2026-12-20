use serde::Serialize;
use small_dot_bridge::{
    start_bridge, Alert, BridgeConfig, BridgeEvent, BridgeHandle, DotStatus, QueueState,
};
use std::sync::Arc;
use tauri::{Emitter, Manager, PhysicalPosition, State};

struct AppBridgeState {
    handle: Arc<BridgeHandle>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct AlertDismissedPayload {
    alert_id: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DotStatusChangedPayload {
    status: DotStatus,
    unread_count: usize,
    working_count: usize,
}

#[tauri::command]
async fn get_active_alerts(state: State<'_, AppBridgeState>) -> Result<Vec<Alert>, String> {
    Ok(state.handle.active_alerts().await)
}

#[tauri::command]
async fn get_queue_state(state: State<'_, AppBridgeState>) -> Result<QueueState, String> {
    Ok(state.handle.queue_state().await)
}

#[tauri::command]
async fn dismiss_alert(
    state: State<'_, AppBridgeState>,
    alert_id: String,
) -> Result<bool, String> {
    Ok(state.handle.dismiss_alert(&alert_id).await)
}

#[tauri::command]
async fn expand_card(state: State<'_, AppBridgeState>) -> Result<bool, String> {
    Ok(state.handle.expand_card().await)
}

#[tauri::command]
async fn collapse_card(state: State<'_, AppBridgeState>) -> Result<bool, String> {
    Ok(state.handle.collapse_card().await)
}

fn position_top_center(app: &tauri::AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };

    if let Ok(Some(monitor)) = window.primary_monitor() {
        let monitor_pos = monitor.position();
        let monitor_size = monitor.size();
        if let Ok(window_size) = window.outer_size() {
            let x = monitor_pos.x
                + ((monitor_size.width as i32 - window_size.width as i32) / 2).max(0);
            let y = monitor_pos.y;
            let _ = window.set_position(PhysicalPosition::new(x, y));
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let handle = tauri::async_runtime::block_on(start_bridge(BridgeConfig::default()))
                .map_err(|err| Box::new(err) as Box<dyn std::error::Error>)?;
            let shared_handle = Arc::new(handle);
            let mut events = shared_handle.subscribe();

            app.manage(AppBridgeState {
                handle: Arc::clone(&shared_handle),
            });

            position_top_center(app.handle());

            let app_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                while let Ok(event) = events.recv().await {
                    match event {
                        BridgeEvent::AlertCreated(alert) => {
                            let _ = app_handle.emit("alert:created", alert);
                        }
                        BridgeEvent::AlertDismissed { alert_id } => {
                            let _ = app_handle.emit(
                                "alert:dismissed",
                                AlertDismissedPayload { alert_id },
                            );
                        }
                        BridgeEvent::CardExpanded => {
                            let _ = app_handle.emit("card:expanded", ());
                        }
                        BridgeEvent::CardCollapsed => {
                            let _ = app_handle.emit("card:collapsed", ());
                        }
                        BridgeEvent::DotStatusChanged {
                            status,
                            unread_count,
                            working_count,
                        } => {
                            let _ = app_handle.emit(
                                "dot:status-changed",
                                DotStatusChangedPayload {
                                    status,
                                    unread_count,
                                    working_count,
                                },
                            );
                        }
                    }
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_active_alerts,
            get_queue_state,
            dismiss_alert,
            expand_card,
            collapse_card
        ])
        .run(tauri::generate_context!())
        .expect("error while running Small Dot desktop application");
}
