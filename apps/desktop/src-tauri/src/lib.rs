mod win32_overlay;

use serde::Serialize;
use small_dot_bridge::{
    restore_placement, start_bridge, Alert, AlertKind, BridgeConfig, BridgeEvent, BridgeHandle,
    BridgeSettings, BridgeSettingsUpdate, DotPlacement, DotStatus, HotkeyAction, HotkeyBindings,
    HotkeyManager, HotkeyRegistrar, HotkeyStore, MonitorBounds, PlacementStore, QueueState, Reply,
    SettingsStore, SuppressionState, WorkingStatus,
};
use std::sync::{Arc, Mutex};
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{Emitter, Manager, Monitor, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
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
struct ChimePlayPayload {
    kind: AlertKind,
}

#[derive(Clone)]
struct TrayControls {
    dnd_item: CheckMenuItem<tauri::Wry>,
    mute_item: CheckMenuItem<tauri::Wry>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct BridgeSettingsSaveResult {
    settings: BridgeSettings,
    restart_required: bool,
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

fn open_settings_window(app: &tauri::AppHandle) {
    if let Some(existing) = app.get_webview_window("settings") {
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        return;
    }

    let _ = WebviewWindowBuilder::new(
        app,
        "settings",
        WebviewUrl::App("index.html#settings".into()),
    )
    .title("Small Dot — Settings")
    .inner_size(540.0, 680.0)
    .min_inner_size(460.0, 520.0)
    .resizable(true)
    .center()
    .build();
}

fn setup_system_tray(
    app: &tauri::App,
    handle: Arc<BridgeHandle>,
    initial_chime_muted: bool,
) -> Result<TrayControls, Box<dyn std::error::Error>> {
    let dnd_item = CheckMenuItem::with_id(app, "dnd", "Do Not Disturb", true, false, None::<&str>)?;
    let mute_item = CheckMenuItem::with_id(
        app,
        "mute_chime",
        "Mute Chime",
        true,
        initial_chime_muted,
        None::<&str>,
    )?;
    let separator = PredefinedMenuItem::separator(app)?;
    let settings_item = MenuItem::with_id(app, "settings", "Settings", true, None::<&str>)?;
    let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[&dnd_item, &mute_item, &separator, &settings_item, &quit_item],
    )?;

    let mut builder = TrayIconBuilder::with_id("small-dot-tray")
        .menu(&menu)
        .tooltip("Small Dot")
        .show_menu_on_left_click(true)
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "dnd" => {
                let bridge = Arc::clone(&handle);
                tauri::async_runtime::spawn(async move {
                    let current = bridge.suppression_state().await;
                    let _ = bridge.set_dnd_enabled(!current.dnd_enabled).await;
                });
            }
            "mute_chime" => {
                let bridge = Arc::clone(&handle);
                tauri::async_runtime::spawn(async move {
                    let current = bridge.suppression_state().await;
                    if let Err(err) = bridge.set_chime_muted(!current.chime_muted).await {
                        eprintln!("[small-dot] failed to persist mute chime toggle: {err}");
                    }
                });
            }
            "settings" => {
                open_settings_window(app);
            }
            "quit" => {
                app.exit(0);
            }
            _ => {}
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder.build(app)?;
    Ok(TrayControls {
        dnd_item,
        mute_item,
    })
}

#[tauri::command]
async fn get_suppression_state(
    state: State<'_, AppBridgeState>,
) -> Result<SuppressionState, String> {
    Ok(state.handle.suppression_state().await)
}

#[tauri::command]
async fn set_dnd_enabled(
    state: State<'_, AppBridgeState>,
    enabled: bool,
) -> Result<SuppressionState, String> {
    Ok(state.handle.set_dnd_enabled(enabled).await)
}

#[tauri::command]
async fn set_chime_muted(
    state: State<'_, AppBridgeState>,
    muted: bool,
) -> Result<SuppressionState, String> {
    state.handle.set_chime_muted(muted).await
}

#[tauri::command]
async fn set_fullscreen_active(
    state: State<'_, AppBridgeState>,
    active: bool,
) -> Result<SuppressionState, String> {
    Ok(state.handle.set_fullscreen_active(active).await)
}

#[tauri::command]
async fn get_bridge_settings(
    state: State<'_, AppBridgeState>,
) -> Result<BridgeSettings, String> {
    Ok(state.handle.settings().await)
}

#[tauri::command]
async fn update_bridge_settings(
    app: tauri::AppHandle,
    state: State<'_, AppBridgeState>,
    update: BridgeSettingsUpdate,
) -> Result<BridgeSettingsSaveResult, String> {
    let updated = state.handle.update_settings(update).await?;
    let active_addr = state.handle.addr();
    let target_addr = updated.socket_addr()?;
    let restart_required = active_addr != target_addr;
    let _ = app.emit("settings:updated", &updated);
    Ok(BridgeSettingsSaveResult {
        settings: updated,
        restart_required,
    })
}

#[tauri::command]
async fn rotate_bearer_token(
    app: tauri::AppHandle,
    state: State<'_, AppBridgeState>,
) -> Result<BridgeSettings, String> {
    let updated = state.handle.rotate_bearer_token().await?;
    let _ = app.emit("settings:updated", &updated);
    Ok(updated)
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
            let config_dir = app
                .path()
                .app_config_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("small-dot"));
            let settings_store = SettingsStore::new(config_dir.join("settings.json"));
            let settings = settings_store
                .load_or_create()
                .map_err(|err| Box::new(err) as Box<dyn std::error::Error>)?;
            let initial_chime_muted = settings.chime_muted;
            let bridge_config = BridgeConfig::from_settings(settings, Some(settings_store))
                .unwrap_or_else(|_| BridgeConfig::default());

            let handle = tauri::async_runtime::block_on(start_bridge(bridge_config))
                .map_err(|err| Box::new(err) as Box<dyn std::error::Error>)?;
            let shared_handle = Arc::new(handle);
            let mut events = shared_handle.subscribe();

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
            let tray_controls =
                setup_system_tray(app, Arc::clone(&shared_handle), initial_chime_muted)?;

            app.manage(AppBridgeState {
                handle: Arc::clone(&shared_handle),
                placement_store,
                hotkeys: Arc::clone(&shared_hotkeys),
            });

            #[cfg(target_os = "windows")]
            {
                let poll_app = app.handle().clone();
                let poll_handle = Arc::clone(&shared_handle);
                tauri::async_runtime::spawn(async move {
                    let mut interval = tokio::time::interval(std::time::Duration::from_secs(1));
                    loop {
                        interval.tick().await;
                        let active = poll_app
                            .get_webview_window("main")
                            .map(|window| win32_overlay::is_fullscreen_app_active(&window))
                            .unwrap_or(false);
                        let _ = poll_handle.set_fullscreen_active(active).await;
                    }
                });
            }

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
                            let suppressed = event_handle.suppression_state().await.is_suppressed;
                            if !suppressed {
                                if let Some(window) = app_handle.get_webview_window("main") {
                                    win32_overlay::show_without_activating(&window);
                                }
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
                        BridgeEvent::ChimeRequested { kind } => {
                            let _ = app_handle.emit("chime:play", ChimePlayPayload { kind });
                        }
                        BridgeEvent::SuppressionChanged(suppression) => {
                            let _ = tray_controls.dnd_item.set_checked(suppression.dnd_enabled);
                            let _ = tray_controls.mute_item.set_checked(suppression.chime_muted);
                            let _ = app_handle.emit("suppression:changed", suppression);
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
            get_bridge_settings,
            update_bridge_settings,
            rotate_bearer_token,
            get_hotkey_bindings,
            update_hotkey_bindings,
            sync_active_card_hotkeys,
            get_suppression_state,
            set_dnd_enabled,
            set_chime_muted,
            set_fullscreen_active
        ])
        .run(tauri::generate_context!())
        .expect("error while running Small Dot desktop application");
}
