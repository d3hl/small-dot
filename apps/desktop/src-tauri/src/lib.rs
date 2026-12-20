mod win32_overlay;

use serde::Serialize;
use small_dot_bridge::{
    restore_placement, start_bridge, Alert, BridgeConfig, BridgeEvent, BridgeHandle, DotPlacement,
    DotStatus, HotkeyAction, HotkeyBindings, HotkeyManager, HotkeyRegistrar, HotkeyStore,
    MonitorBounds, PlacementStore, QueueState, Reply, WorkingStatus,
};
use std::sync::{Arc, Mutex};
use tauri::{Emitter, Manager, Monitor, State, WebviewWindow};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

struct TauriHotkeyRegistrar {
    app: tauri::AppHandle,
}

impl HotkeyRegistrar for TauriHotkeyRegistrar {
    fn register(&mut self, accelerator: &str, action: HotkeyAction) -> Result<(), String> {
        self.app
            .global_shortcut()
            .on_shortcut(accelerator, move |app, _shortcut, event| {
                if event.state == ShortcutState::Pressed {
                    handle_hotkey_trigger(app, action);
                }
            })
            .map_err(|err| err.to_string())
    }

    fn unregister(&mut self, accelerator: &str) -> Result<(), String> {
        self.app
            .global_shortcut()
            .unregister(accelerator)
            .map_err(|err| err.to_string())
    }
}

fn handle_hotkey_trigger(app: &tauri::AppHandle, action: HotkeyAction) {
    if matches!(action, HotkeyAction::FocusReply) {
        if let Some(window) = app.get_webview_window("main") {
            win32_overlay::focus_for_interaction(&window);
        }
    }
    let _ = app.emit("hotkey:triggered", action);
}

struct AppBridgeState {
    handle: Arc<BridgeHandle>,
    placement_store: PlacementStore,
    hotkeys: Arc<Mutex<HotkeyManager<TauriHotkeyRegistrar>>>,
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

#[tauri::command]
async fn get_hotkey_bindings(state: State<'_, AppBridgeState>) -> Result<HotkeyBindings, String> {
    let manager = state
        .hotkeys
        .lock()
        .map_err(|_| "hotkey manager lock poisoned".to_string())?;
    Ok(manager.bindings().clone())
}

#[tauri::command]
async fn update_hotkey_bindings(
    app: tauri::AppHandle,
    state: State<'_, AppBridgeState>,
    bindings: HotkeyBindings,
) -> Result<HotkeyBindings, String> {
    let updated = {
        let mut manager = state
            .hotkeys
            .lock()
            .map_err(|_| "hotkey manager lock poisoned".to_string())?;
        manager
            .update_bindings(bindings)
            .map_err(|err| err.to_string())?
    };
    let _ = app.emit("hotkeys:updated", &updated);
    Ok(updated)
}

#[tauri::command]
async fn sync_active_card_hotkeys(
    state: State<'_, AppBridgeState>,
    expanded: bool,
    choice_count: usize,
) -> Result<(), String> {
    let mut manager = state
        .hotkeys
        .lock()
        .map_err(|_| "hotkey manager lock poisoned".to_string())?;
    manager
        .sync_card_context(expanded, choice_count)
        .map_err(|err| err.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(|app| {
            let handle = tauri::async_runtime::block_on(start_bridge(BridgeConfig::default()))
                .map_err(|err| Box::new(err) as Box<dyn std::error::Error>)?;
            let shared_handle = Arc::new(handle);
            let mut events = shared_handle.subscribe();

            let config_dir = app
                .path()
                .app_config_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("small-dot"));
            let placement_store = PlacementStore::new(config_dir.join("placement.json"));
            let hotkey_store = HotkeyStore::new(config_dir.join("hotkeys.json"));

            let (hotkey_manager, startup_errors) = HotkeyManager::new_best_effort(
                TauriHotkeyRegistrar {
                    app: app.handle().clone(),
                },
                Some(hotkey_store),
            );
            for err in startup_errors {
                eprintln!("[small-dot] hotkey startup registration warning: {err}");
            }
            let shared_hotkeys = Arc::new(Mutex::new(hotkey_manager));

            initialize_overlay_window(app.handle(), &placement_store);

            app.manage(AppBridgeState {
                handle: Arc::clone(&shared_handle),
                placement_store,
                hotkeys: Arc::clone(&shared_hotkeys),
            });

            let app_handle = app.handle().clone();
            let event_handle = Arc::clone(&shared_handle);
            let event_hotkeys = Arc::clone(&shared_hotkeys);
            tauri::async_runtime::spawn(async move {
                while let Ok(event) = events.recv().await {
                    let should_sync_hotkeys = matches!(
                        event,
                        BridgeEvent::AlertCreated(_)
                            | BridgeEvent::AlertDismissed { .. }
                            | BridgeEvent::CardExpanded
                            | BridgeEvent::CardCollapsed
                    );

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

                    if should_sync_hotkeys {
                        let queue_state = event_handle.queue_state().await;
                        if let Ok(mut manager) = event_hotkeys.lock() {
                            if let Err(err) = manager.sync_from_queue_state(&queue_state, 0) {
                                eprintln!("[small-dot] hotkey context sync warning: {err}");
                            }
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
            focus_overlay_window,
            get_hotkey_bindings,
            update_hotkey_bindings,
            sync_active_card_hotkeys
        ])
        .run(tauri::generate_context!())
        .expect("error while running Small Dot desktop application");
}
