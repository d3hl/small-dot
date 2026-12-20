use crate::commands::TauriHotkeyRegistrar;
use crate::tray::TrayControls;
use crate::win32_overlay;
use serde::Serialize;
use small_dot_bridge::{AlertKind, BridgeEvent, BridgeHandle, DotStatus, HotkeyManager};
use std::sync::{Arc, Mutex};
use tauri::{Emitter, Manager};
use tokio::sync::broadcast;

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

pub fn spawn_fullscreen_monitor(app_handle: tauri::AppHandle, handle: Arc<BridgeHandle>) {
    #[cfg(target_os = "windows")]
    {
        tauri::async_runtime::spawn(async move {
            let mut interval = tokio::time::interval(std::time::Duration::from_secs(1));
            loop {
                interval.tick().await;
                let active = app_handle
                    .get_webview_window("main")
                    .map(|window| win32_overlay::is_fullscreen_app_active(&window))
                    .unwrap_or(false);
                let _ = handle.set_fullscreen_active(active).await;
            }
        });
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app_handle, handle);
    }
}

pub fn spawn_bridge_event_loop(
    app_handle: tauri::AppHandle,
    event_handle: Arc<BridgeHandle>,
    event_hotkeys: Arc<Mutex<HotkeyManager<TauriHotkeyRegistrar>>>,
    tray_controls: TrayControls,
    mut events: broadcast::Receiver<BridgeEvent>,
) {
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
                    let _ = app_handle.emit("alert:dismissed", AlertDismissedPayload { alert_id });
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
}
