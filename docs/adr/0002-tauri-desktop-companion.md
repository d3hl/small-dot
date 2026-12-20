# Tauri v2 for the Windows desktop companion

Small Dot runs continuously in the background as a frameless, always-on-top, non-focus-stealing bezel overlay with smooth expand/collapse animations, global hotkeys, and multi-monitor top-edge snapping. We decided to build the Windows companion with Tauri v2 (Rust backend + React/TypeScript/Tailwind UI) rather than Electron or native C# (WPF/WinUI 3).

## Considered Options

- **Electron**: Rejected due to higher idle memory overhead (~100–150 MB) for a persistent always-on companion utility.
- **Native C# (WPF / WinUI 3)**: Rejected because matching the dark notch animations and typography from the target UI is faster in CSS/React, while Tauri's Rust layer still gives direct Win32 API access for non-activating overlays, fullscreen detection, and multi-monitor positioning.

## Consequences

- Rust owns the Win32 window behavior, embedded HTTP/WebSocket server, tray menu, and configurable global shortcuts.
- Windows `.exe`/`.msi` release builds are produced via GitHub Actions (`windows-latest`) or locally on Windows, while Linux development focuses on shared protocol, Orca plugin, and web UI iteration.
