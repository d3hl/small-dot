mod win32_overlay;

use serde::Serialize;
use small_dot_bridge::{
    restore_placement, start_bridge, Alert, BridgeConfig, BridgeEvent, BridgeHandle, DotPlacement,
    DotStatus, MonitorBounds, PlacementStore, QueueState, Reply, WorkingStatus,
};
use std::sync::Arc;
use tauri::{Emitter, Manager, Monitor, State, WebviewWindow};

struct AppBridgeState {
    handle: Arc<BridgeHandle>,
    placement_store: PlacementStore,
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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PlacementContext {
    monitors: Vec<MonitorBounds>,
    window_width: u32,
    window_x: i32,
    window_y: i32,
    placement: Option<DotPlacement>,
}

fn monitor_id(monitor: &Monitor) -> String {
    if let Some(name) = monitor.name() {
        if !name.trim().is_empty() {
            return name.to_string();
        }
    }
    let pos = monitor.position();
    let size = monitor.size();
    format!("monitor-{}x{}@{},{}", size.width, size.height, pos.x, pos.y)
}

fn list_monitors(window: &WebviewWindow) -> Vec<MonitorBounds> {
    let primary_key = window.primary_monitor().ok().flatten().map(|m| {
        let pos = m.position();
        let size = m.size();
        (pos.x, pos.y, size.width, size.height)
    });

    let monitors = window.available_monitors().unwrap_or_default();
    monitors
        .into_iter()
        .map(|monitor| {
            let pos = monitor.position();
            let size = monitor.size();
            let is_primary = primary_key
                .map(|pk| pk == (pos.x, pos.y, size.width, size.height))
                .unwrap_or(false);
            MonitorBounds {
                id: monitor_id(&monitor),
                x: pos.x,
                y: pos.y,
                width: size.width,
                height: size.height,
                is_primary,
            }
        })
        .collect()
}

fn initialize_overlay_window(app: &tauri::AppHandle, placement_store: &PlacementStore) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };

    win32_overlay::apply_non_activating_overlay(&window);

    let monitors = list_monitors(&window);
    let window_width = window
        .outer_size()
        .map(|size| size.width)
        .unwrap_or(420);
    let saved = placement_store.load();

    if let Some(snapped) = restore_placement(saved.as_ref(), window_width, &monitors) {
        win32_overlay::move_without_activating(&window, snapped.x, snapped.y);
    }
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
async fn expand_card(state: State<'_, AppBridgeState>) -> Result<bool, String> {
    Ok(state.handle.expand_card().await)
}

#[tauri::command]
async fn collapse_card(state: State<'_, AppBridgeState>) -> Result<bool, String> {
    Ok(state.handle.collapse_card().await)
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

#[tauri::command]
async fn get_placement_context(
    app: tauri::AppHandle,
    state: State<'_, AppBridgeState>,
) -> Result<PlacementContext, String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "main overlay window not found".to_string())?;

    let monitors = list_monitors(&window);
    let window_width = window
        .outer_size()
        .map(|size| size.width)
        .unwrap_or(420);
    let pos = window
        .outer_position()
        .map(|p| (p.x, p.y))
        .unwrap_or((0, 0));

    Ok(PlacementContext {
        monitors,
        window_width,
        window_x: pos.0,
        window_y: pos.1,
        placement: state.placement_store.load(),
    })
}

#[tauri::command]
async fn set_window_position(app: tauri::AppHandle, x: i32, y: i32) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "main overlay window not found".to_string())?;

    win32_overlay::move_without_activating(&window, x, y);
    Ok(())
}

#[tauri::command]
async fn save_dot_placement(
    state: State<'_, AppBridgeState>,
    placement: DotPlacement,
) -> Result<(), String> {
    state
        .placement_store
        .save(&placement)
        .map_err(|err| err.to_string())
}

#[tauri::command]
async fn focus_overlay_window(app: tauri::AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "main overlay window not found".to_string())?;

    win32_overlay::focus_for_interaction(&window);
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let handle = tauri::async_runtime::block_on(start_bridge(BridgeConfig::default()))
                .map_err(|err| Box::new(err) as Box<dyn std::error::Error>)?;
            let shared_handle = Arc::new(handle);
            let mut events = shared_handle.subscribe();

            let placement_path = app
                .path()
                .app_config_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("small-dot"))
                .join("placement.json");
            let placement_store = PlacementStore::new(placement_path);

            initialize_overlay_window(app.handle(), &placement_store);

            app.manage(AppBridgeState {
                handle: Arc::clone(&shared_handle),
                placement_store,
            });

            let app_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                while let Ok(event) = events.recv().await {
                    match event {
                        BridgeEvent::AlertCreated(alert) => {
                            if let Some(window) = app_handle.get_webview_window("main") {
                                win32_overlay::show_without_activating(&window);
                            }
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
            get_queue_state,
            get_working_status,
            dismiss_alert,
            expand_card,
            collapse_card,
            submit_reply,
            jump_to_alert,
            get_placement_context,
            set_window_position,
            save_dot_placement,
            focus_overlay_window
        ])
        .run(tauri::generate_context!())
        .expect("error while running Small Dot desktop application");
}
