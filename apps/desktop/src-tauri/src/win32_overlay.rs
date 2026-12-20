use tauri::WebviewWindow;

#[cfg(target_os = "windows")]
mod platform {
    use tauri::WebviewWindow;
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowLongPtrW, SetForegroundWindow, SetWindowLongPtrW, SetWindowPos, ShowWindow,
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
}

#[cfg(not(target_os = "windows"))]
mod platform {
    use tauri::{PhysicalPosition, WebviewWindow};

    pub fn apply_non_activating_overlay(_window: &WebviewWindow) {}

    pub fn show_without_activating(_window: &WebviewWindow) {}

    pub fn move_without_activating(window: &WebviewWindow, x: i32, y: i32) {
        let _ = window.set_position(PhysicalPosition::new(x, y));
    }

    pub fn focus_for_interaction(window: &WebviewWindow) {
        let _ = window.set_focus();
    }
}

pub fn apply_non_activating_overlay(window: &WebviewWindow) {
    platform::apply_non_activating_overlay(window);
}

pub fn show_without_activating(window: &WebviewWindow) {
    platform::show_without_activating(window);
}

pub fn move_without_activating(window: &WebviewWindow, x: i32, y: i32) {
    platform::move_without_activating(window, x, y);
}

pub fn focus_for_interaction(window: &WebviewWindow) {
    platform::focus_for_interaction(window);
}
