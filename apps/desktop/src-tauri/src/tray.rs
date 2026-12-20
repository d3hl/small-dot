use small_dot_bridge::BridgeHandle;
use std::sync::Arc;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

#[derive(Clone)]
pub struct TrayControls {
    pub dnd_item: CheckMenuItem<tauri::Wry>,
    pub mute_item: CheckMenuItem<tauri::Wry>,
}

pub fn open_settings_window(app: &tauri::AppHandle) {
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

pub fn setup_system_tray(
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
        &[
            &dnd_item,
            &mute_item,
            &separator,
            &settings_item,
            &quit_item,
        ],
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
