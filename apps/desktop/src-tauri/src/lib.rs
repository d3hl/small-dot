use serde::Serialize;
use small_dot_bridge::{
    start_bridge, Alert, BridgeConfig, BridgeEvent, BridgeHandle, Reply, WorkingStatus,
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

#[tauri::command]
async fn get_active_alerts(state: State<'_, AppBridgeState>) -> Result<Vec<Alert>, String> {
    Ok(state.handle.active_alerts().await)
}

#[tauri::command]
async fn get_working_status(state: State<'_, AppBridgeState>) -> Result<WorkingStatus, String> {
    Ok(state.handle.working_status().await)
}

#[tauri::command]
async fn dismiss_alert(
    state: State<'_, AppBridgeState>,
    alert_id: String,
) -> Result<bool, String> {
    Ok(state.handle.dismiss_alert(&alert_id).await)
}

#[tauri::command]
async fn submit_reply(state: State<'_, AppBridgeState>, reply: Reply) -> Result<(), String> {
    state.handle.submit_reply(reply).await
}

#[tauri::command]
async fn jump_to_alert(
    state: State<'_, AppBridgeState>,
    alert_id: String,
) -> Result<(), String> {
    state.handle.jump_to_alert(&alert_id).await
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
                        BridgeEvent::WorkingStatusChanged(status) => {
                            let _ = app_handle.emit("agent:working", status);
                        }
                    }
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_active_alerts,
            get_working_status,
            dismiss_alert,
            submit_reply,
            jump_to_alert
        ])
        .run(tauri::generate_context!())
        .expect("error while running Small Dot desktop application");
}
