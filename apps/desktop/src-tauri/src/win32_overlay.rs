#[cfg(target_os = "windows")]
mod platform {
    use tauri::WebviewWindow;
    use windows_sys::Win32::Foundation::{HWND, RECT, S_OK};
    use windows_sys::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };
    use windows_sys::Win32::UI::Shell::{
        SHQueryUserNotificationState, QUERY_USER_NOTIFICATION_STATE, QUNS_BUSY,
        QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetDesktopWindow, GetForegroundWindow, GetShellWindow, GetWindowLongPtrW, GetWindowRect,
        IsWindowVisible, SetForegroundWindow, SetWindowLongPtrW, SetWindowPos, ShowWindow,
        GWL_EXSTYLE, HWND_TOPMOST, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE,
        SW_SHOWNOACTIVATE, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST,
    };

    fn raw_hwnd(window: &WebviewWindow) -> Option<HWND> {
        window.hwnd().ok().map(|hwnd| hwnd.0 as HWND)
    }

    /// Applies Win32 non-activating overlay extended styles (`WS_EX_NOACTIVATE`,
    /// `WS_EX_TOOLWINDOW`, `WS_EX_TOPMOST`) so expanding a Card never steals keyboard focus
    /// from the user's current foreground application.
    pub fn apply_non_activating_overlay(window: &WebviewWindow) {
        let Some(hwnd) = raw_hwnd(window) else {
            return;
        };

        unsafe {
            let current_ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            let next_ex_style = current_ex_style
                | (WS_EX_NOACTIVATE as isize)
                | (WS_EX_TOOLWINDOW as isize)
                | (WS_EX_TOPMOST as isize);

            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, next_ex_style);
            SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );
        }
    }

    /// Ensures the overlay window is visible and topmost without activating it or stealing focus.
    pub fn show_without_activating(window: &WebviewWindow) {
        let Some(hwnd) = raw_hwnd(window) else {
            return;
        };

        unsafe {
            ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
    }

    /// Moves the overlay window to `(x, y)` in physical screen coordinates without activating it.
    pub fn move_without_activating(window: &WebviewWindow, x: i32, y: i32) {
        let Some(hwnd) = raw_hwnd(window) else {
            return;
        };

        unsafe {
            SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                x,
                y,
                0,
                0,
                SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
    }

    /// Resizes and moves the overlay window in physical screen coordinates without activating it.
    pub fn resize_and_move_without_activating(
        window: &WebviewWindow,
        x: i32,
        y: i32,
        width: u32,
        height: u32,
    ) {
        let Some(hwnd) = raw_hwnd(window) else {
            return;
        };

        unsafe {
            SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                x,
                y,
                width as i32,
                height as i32,
                SWP_NOACTIVATE,
            );
        }
    }

    /// Explicitly grants foreground focus to the overlay when the user clicks the Card
    /// or triggers a focus hotkey.
    pub fn focus_for_interaction(window: &WebviewWindow) {
        if let Some(hwnd) = raw_hwnd(window) {
            unsafe {
                SetForegroundWindow(hwnd);
            }
        }
        let _ = window.set_focus();
    }

    /// Detects whether a full-screen application, presentation, or borderless full-screen video
    /// is currently active on the foreground monitor.
    pub fn is_fullscreen_app_active(window: &WebviewWindow) -> bool {
        unsafe {
            let mut state: QUERY_USER_NOTIFICATION_STATE = 0;
            if SHQueryUserNotificationState(&mut state) == S_OK
                && (state == QUNS_BUSY
                    || state == QUNS_RUNNING_D3D_FULL_SCREEN
                    || state == QUNS_PRESENTATION_MODE)
            {
                return true;
            }

            let fg = GetForegroundWindow();
            if fg.is_null() {
                return false;
            }
            if Some(fg) == raw_hwnd(window) {
                return false;
            }
            if fg == GetDesktopWindow() || fg == GetShellWindow() || IsWindowVisible(fg) == 0 {
                return false;
            }

            let mut win_rect: RECT = std::mem::zeroed();
            if GetWindowRect(fg, &mut win_rect) == 0 {
                return false;
            }

            let monitor = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
            if monitor.is_null() {
                return false;
            }

            let mut monitor_info: MONITORINFO = std::mem::zeroed();
            monitor_info.cbSize = std::mem::size_of::<MONITORINFO>() as u32;
            if GetMonitorInfoW(monitor, &mut monitor_info) == 0 {
                return false;
            }

            let mon = monitor_info.rcMonitor;
            win_rect.left <= mon.left
                && win_rect.top <= mon.top
                && win_rect.right >= mon.right
                && win_rect.bottom >= mon.bottom
        }
    }
}

#[cfg(not(target_os = "windows"))]
mod platform {
    use tauri::{PhysicalPosition, PhysicalSize, WebviewWindow};

    pub fn apply_non_activating_overlay(_window: &WebviewWindow) {}

    pub fn show_without_activating(_window: &WebviewWindow) {}

    pub fn move_without_activating(window: &WebviewWindow, x: i32, y: i32) {
        let _ = window.set_position(PhysicalPosition::new(x, y));
    }

    pub fn resize_and_move_without_activating(
        window: &WebviewWindow,
        x: i32,
        y: i32,
        width: u32,
        height: u32,
    ) {
        let _ = window.set_size(PhysicalSize::new(width, height));
        let _ = window.set_position(PhysicalPosition::new(x, y));
    }

    pub fn focus_for_interaction(window: &WebviewWindow) {
        let _ = window.set_focus();
    }

    #[cfg_attr(not(target_os = "windows"), allow(dead_code))]
    pub fn is_fullscreen_app_active(_window: &WebviewWindow) -> bool {
        false
    }
}

pub use platform::*;
