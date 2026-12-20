# Coding Standards

Judgement-call standards enforced during code review. Mechanical formatting, lint, and type checks live in Prettier, TypeScript, `cargo fmt`, and `cargo clippy`.

## IPC & Bridge Seams

- Keep `DesktopBridge` (and equivalent Rust/TS seam traits) **non-optional** when the production implementation supplies every method. Use a shared test double factory (`createMockBridge`) instead of marking production interface methods optional and adding fallback branches.

## Windows Coordinate Spaces (DPI)

- Keep Win32 **physical pixel** coordinates and WebView **CSS logical pixel** coordinates explicitly converted at the boundary (`window.devicePixelRatio || 1`). Never add raw CSS pointer deltas directly to Win32 monitor/window coordinates.
- Any overlay window resize or move triggered by incoming Alerts must preserve `WS_EX_NOACTIVATE` / `SWP_NOACTIVATE` non-focus-stealing semantics and keep the collapsed Dot compact so it does not intercept clicks over underlying windows.

## Security & Credential Lifecycle

- Rotating or revoking a bearer token must immediately sever active stateful connections (such as connected WebSocket sessions), not only reject future handshakes.
- Keep HTTP/WebSocket surface area strictly scoped to documented endpoints (`POST /alerts` and `/ws`).

## Module Boundaries

- Split `apps/desktop/src-tauri` by change reason (`commands.rs`, `tray.rs`, `events.rs`, `win32_overlay.rs`) rather than accumulating unrelated responsibilities in `lib.rs`.
- Follow domain terminology in `GLOSSARY.md` (`Dot`, `Card`, `Alert`, `Source`, `Reply`, `Alert Kind`).
