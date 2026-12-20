mod commands;
mod events;
mod tray;
mod win32_overlay;

use commands::{initialize_overlay_window, AppBridgeState, TauriHotkeyRegistrar};
use events::{spawn_bridge_event_loop, spawn_fullscreen_monitor};
use small_dot_bridge::{
    start_bridge, BridgeConfig, HotkeyManager, HotkeyStore, PlacementStore, SettingsStore,
};
use std::sync::{Arc, Mutex};
use tauri::Manager;
use tray::setup_system_tray;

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
            let events = shared_handle.subscribe();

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

            spawn_fullscreen_monitor(app.handle().clone(), Arc::clone(&shared_handle));
            spawn_bridge_event_loop(
                app.handle().clone(),
                Arc::clone(&shared_handle),
                Arc::clone(&shared_hotkeys),
                tray_controls,
                events,
            );

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_active_alerts,
            commands::get_queue_state,
            commands::get_working_status,
            commands::dismiss_alert,
            commands::expand_card,
            commands::collapse_card,
            commands::submit_reply,
            commands::jump_to_alert,
            commands::get_placement_context,
            commands::set_window_position,
            commands::resize_overlay_window,
            commands::save_dot_placement,
            commands::focus_overlay_window,
            commands::get_bridge_settings,
            commands::update_bridge_settings,
            commands::rotate_bearer_token,
            commands::get_hotkey_bindings,
            commands::update_hotkey_bindings,
            commands::sync_active_card_hotkeys,
            commands::get_suppression_state,
            commands::set_dnd_enabled,
            commands::set_chime_muted,
            commands::set_fullscreen_active
        ])
        .run(tauri::generate_context!())
        .expect("error while running Small Dot desktop application");
}
