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
        IsWindowVisible, IsZoomed, SetForegroundWindow, SetWindowLongPtrW, SetWindowPos,
        ShowWindow, GWL_EXSTYLE, GWL_STYLE, HWND_TOPMOST, SWP_FRAMECHANGED, SWP_NOACTIVATE,
        SWP_NOMOVE, SWP_NOSIZE, SW_SHOWNOACTIVATE, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
        WS_EX_TOPMOST,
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

            let style = GetWindowLongPtrW(fg, GWL_STYLE);
            let is_zoomed = IsZoomed(fg) != 0;
            let mon = monitor_info.rcMonitor;
            super::is_borderless_fullscreen_rect(
                win_rect.left,
                win_rect.top,
                win_rect.right,
                win_rect.bottom,
                mon.left,
                mon.top,
                mon.right,
                mon.bottom,
                is_zoomed,
                style,
            )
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

const WS_CAPTION_FLAG: isize = 0x00C0_0000;
const WS_THICKFRAME_FLAG: isize = 0x0004_0000;

/// Returns `true` when a foreground window's rectangle covers its monitor AND it is not
/// merely a normal maximized desktop window (which also covers `rcMonitor` when the
/// Windows taskbar is auto-hidden).
#[cfg_attr(not(any(target_os = "windows", test)), allow(dead_code))]
pub(crate) fn is_borderless_fullscreen_rect(
    win_left: i32,
    win_top: i32,
    win_right: i32,
    win_bottom: i32,
    mon_left: i32,
    mon_top: i32,
    mon_right: i32,
    mon_bottom: i32,
    is_zoomed: bool,
    window_style: isize,
) -> bool {
    let covers_monitor = win_left <= mon_left
        && win_top <= mon_top
        && win_right >= mon_right
        && win_bottom >= mon_bottom;
    if !covers_monitor {
        return false;
    }

    let has_standard_frame = (window_style & WS_CAPTION_FLAG) == WS_CAPTION_FLAG
        || (window_style & WS_THICKFRAME_FLAG) != 0;
    if is_zoomed && has_standard_frame {
        return false;
    }

    true
}

#[cfg(test)]
mod tests {
    use super::{is_borderless_fullscreen_rect, WS_CAPTION_FLAG, WS_THICKFRAME_FLAG};

    #[test]
    fn normal_maximized_window_on_autohide_taskbar_is_not_fullscreen() {
        let style = WS_CAPTION_FLAG | WS_THICKFRAME_FLAG;
        assert!(!is_borderless_fullscreen_rect(
            -8, -8, 3848, 2168, 0, 0, 3840, 2160, true, style,
        ));
    }

    #[test]
    fn borderless_fullscreen_popup_covering_monitor_is_fullscreen() {
        let ws_popup = 0x8000_0000_u32 as i32 as isize;
        assert!(is_borderless_fullscreen_rect(
            0, 0, 3840, 2160, 0, 0, 3840, 2160, false, ws_popup,
        ));
        assert!(is_borderless_fullscreen_rect(
            0, 0, 3840, 2160, 0, 0, 3840, 2160, true, ws_popup,
        ));
    }

    #[test]
    fn smaller_window_is_not_fullscreen() {
        let ws_popup = 0x8000_0000_u32 as i32 as isize;
        assert!(!is_borderless_fullscreen_rect(
            0, 0, 3840, 2159, 0, 0, 3840, 2160, false, ws_popup,
        ));
    }
}
