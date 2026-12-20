use crate::win32_overlay;
use serde::Serialize;
use small_dot_bridge::{
    restore_placement, Alert, BridgeHandle, BridgeSettings, BridgeSettingsUpdate, DotPlacement,
    HotkeyAction, HotkeyBindings, HotkeyManager, HotkeyRegistrar, MonitorBounds, PlacementStore,
    QueueState, Reply, SuppressionState, WorkingStatus,
};
use std::sync::{Arc, Mutex};
use tauri::{Emitter, Manager, Monitor, State, WebviewWindow};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

pub struct TauriHotkeyRegistrar {
    pub app: tauri::AppHandle,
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

pub struct AppBridgeState {
    pub handle: Arc<BridgeHandle>,
    pub placement_store: PlacementStore,
    pub hotkeys: Arc<Mutex<HotkeyManager<TauriHotkeyRegistrar>>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeSettingsSaveResult {
    pub settings: BridgeSettings,
    pub restart_required: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlacementContext {
    pub monitors: Vec<MonitorBounds>,
    pub window_width: u32,
    pub window_x: i32,
    pub window_y: i32,
    pub placement: Option<DotPlacement>,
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

pub fn list_monitors(window: &WebviewWindow) -> Vec<MonitorBounds> {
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

pub fn initialize_overlay_window(app: &tauri::AppHandle, placement_store: &PlacementStore) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };

    win32_overlay::apply_non_activating_overlay(&window);

    let monitors = list_monitors(&window);
    let window_width = window.outer_size().map(|size| size.width).unwrap_or(120);
    let saved = placement_store.load();

    if let Some(snapped) = restore_placement(saved.as_ref(), window_width, &monitors) {
        win32_overlay::move_without_activating(&window, snapped.x, snapped.y);
    }
}

#[tauri::command]
pub async fn get_active_alerts(state: State<'_, AppBridgeState>) -> Result<Vec<Alert>, String> {
    Ok(state.handle.active_alerts().await)
}

#[tauri::command]
pub async fn get_queue_state(state: State<'_, AppBridgeState>) -> Result<QueueState, String> {
    Ok(state.handle.queue_state().await)
}

#[tauri::command]
pub async fn get_working_status(state: State<'_, AppBridgeState>) -> Result<WorkingStatus, String> {
    Ok(state.handle.working_status().await)
}

#[tauri::command]
pub async fn dismiss_alert(
    state: State<'_, AppBridgeState>,
    alert_id: String,
) -> Result<bool, String> {
    Ok(state.handle.dismiss_alert(&alert_id).await)
}

#[tauri::command]
pub async fn expand_card(state: State<'_, AppBridgeState>) -> Result<bool, String> {
    Ok(state.handle.expand_card().await)
}

#[tauri::command]
pub async fn collapse_card(state: State<'_, AppBridgeState>) -> Result<bool, String> {
    Ok(state.handle.collapse_card().await)
}

#[tauri::command]
pub async fn submit_reply(state: State<'_, AppBridgeState>, reply: Reply) -> Result<(), String> {
    state.handle.submit_reply(reply).await
}

#[tauri::command]
pub async fn jump_to_alert(
    state: State<'_, AppBridgeState>,
    alert_id: String,
) -> Result<(), String> {
    #[cfg(windows)]
    if let Ok(environment) = std::env::var("SMALL_DOT_ORCA_ENVIRONMENT") {
        let alert = state
            .handle
            .active_alerts()
            .await
            .into_iter()
            .find(|alert| alert.id == alert_id)
            .ok_or("Alert not found")?;
        if matches!(
            alert.source.kind,
            small_dot_bridge::SourceKind::OrcaAgent | small_dot_bridge::SourceKind::OrcaBot
        ) {
            if let Some(terminal) = alert.source.terminal_id {
                return tauri::async_runtime::spawn_blocking(move || {
                    switch_windows_terminal(&environment, &terminal)
                })
                .await
                .map_err(|e| e.to_string())?;
            }
        }
    }
    state.handle.jump_to_alert(&alert_id).await
}

#[cfg(windows)]
fn switch_windows_terminal(environment: &str, terminal: &str) -> Result<(), String> {
    use std::os::windows::process::CommandExt;

    // Resolve the CLI from PATH only. Small Dot's working directory may contain other executables.
    let cli = std::env::var_os("PATH")
        .into_iter()
        .flat_map(|path| std::env::split_paths(&path).collect::<Vec<_>>())
        .filter(|dir| dir.is_absolute())
        .map(|dir| dir.join("orca.exe"))
        .find(|path| path.is_file())
        .ok_or("Add the Windows Orca CLI (orca.exe) to PATH and restart Small Dot.")?;
    let output = std::process::Command::new(cli)
        .args([
            "terminal",
            "switch",
            "--environment",
            environment,
            "--terminal",
            terminal,
            "--json",
        ])
        .creation_flags(0x08000000) // CREATE_NO_WINDOW
        .output()
        .map_err(|e| format!("Could not run the Windows Orca CLI: {e}"))?;
    let response: serde_json::Value = serde_json::from_slice(&output.stdout)
        .map_err(|_| "Windows Orca did not return a terminal switch result.")?;
    if output.status.success()
        && response
            .pointer("/result/focus/navigated")
            .and_then(|v| v.as_bool())
            == Some(true)
    {
        return Ok(());
    }
    Err(response.pointer("/error/message").and_then(|v| v.as_str())
        .unwrap_or("Orca did not confirm navigation. Check the paired environment in the Windows Orca desktop app.")
        .to_owned())
}

#[tauri::command]
pub async fn get_placement_context(
    app: tauri::AppHandle,
    state: State<'_, AppBridgeState>,
) -> Result<PlacementContext, String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "main overlay window not found".to_string())?;

    let monitors = list_monitors(&window);
    let window_width = window.outer_size().map(|size| size.width).unwrap_or(120);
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
pub async fn set_window_position(app: tauri::AppHandle, x: i32, y: i32) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "main overlay window not found".to_string())?;

    win32_overlay::move_without_activating(&window, x, y);
    Ok(())
}

#[tauri::command]
pub async fn resize_overlay_window(
    app: tauri::AppHandle,
    state: State<'_, AppBridgeState>,
    width: f64,
    height: f64,
) -> Result<(), String> {
    if !width.is_finite() || !height.is_finite() || width <= 0.0 || height <= 0.0 {
        return Err("width and height must be positive finite numbers".to_string());
    }

    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "main overlay window not found".to_string())?;

    let scale = window.scale_factor().unwrap_or(1.0);
    let phys_width = (width * scale).round().max(1.0) as u32;
    let phys_height = (height * scale).round().max(1.0) as u32;

    let monitors = list_monitors(&window);
    let saved = state.placement_store.load();

    if let Some(snapped) = restore_placement(saved.as_ref(), phys_width, &monitors) {
        win32_overlay::resize_and_move_without_activating(
            &window,
            snapped.x,
            snapped.y,
            phys_width,
            phys_height,
        );
    } else {
        let pos = window
            .outer_position()
            .map(|p| (p.x, p.y))
            .unwrap_or((0, 0));
        win32_overlay::resize_and_move_without_activating(
            &window,
            pos.0,
            pos.1,
            phys_width,
            phys_height,
        );
    }

    Ok(())
}

#[tauri::command]
pub async fn save_dot_placement(
    state: State<'_, AppBridgeState>,
    placement: DotPlacement,
) -> Result<(), String> {
    state
        .placement_store
        .save(&placement)
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub async fn focus_overlay_window(app: tauri::AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window("main")
        .ok_or_else(|| "main overlay window not found".to_string())?;

    win32_overlay::focus_for_interaction(&window);
    Ok(())
}

#[tauri::command]
pub async fn get_suppression_state(
    state: State<'_, AppBridgeState>,
) -> Result<SuppressionState, String> {
    Ok(state.handle.suppression_state().await)
}

#[tauri::command]
pub async fn set_dnd_enabled(
    state: State<'_, AppBridgeState>,
    enabled: bool,
) -> Result<SuppressionState, String> {
    Ok(state.handle.set_dnd_enabled(enabled).await)
}

#[tauri::command]
pub async fn set_chime_muted(
    state: State<'_, AppBridgeState>,
    muted: bool,
) -> Result<SuppressionState, String> {
    state.handle.set_chime_muted(muted).await
}

#[tauri::command]
pub async fn set_fullscreen_active(
    state: State<'_, AppBridgeState>,
    active: bool,
) -> Result<SuppressionState, String> {
    Ok(state.handle.set_fullscreen_active(active).await)
}

#[tauri::command]
pub async fn get_bridge_settings(
    state: State<'_, AppBridgeState>,
) -> Result<BridgeSettings, String> {
    Ok(state.handle.settings().await)
}

#[tauri::command]
pub async fn update_bridge_settings(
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
pub async fn rotate_bearer_token(
    app: tauri::AppHandle,
    state: State<'_, AppBridgeState>,
) -> Result<BridgeSettings, String> {
    let updated = state.handle.rotate_bearer_token().await?;
    let _ = app.emit("settings:updated", &updated);
    Ok(updated)
}

#[tauri::command]
pub async fn get_hotkey_bindings(
    state: State<'_, AppBridgeState>,
) -> Result<HotkeyBindings, String> {
    let manager = state
        .hotkeys
        .lock()
        .map_err(|_| "hotkey manager lock poisoned".to_string())?;
    Ok(manager.bindings().clone())
}

#[tauri::command]
pub async fn update_hotkey_bindings(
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
pub async fn sync_active_card_hotkeys(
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
