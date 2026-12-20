# Windows Manual Smoke Verification Checklist

Use this checklist to verify OS-level Windows behaviors that sit outside automated unit and integration seams before cutting a release or signing off on Windows windowing changes.

Terminology follows [`GLOSSARY.md`](../GLOSSARY.md) (**Dot**, **Card**, **Alert**, **Source**, **Reply**, **Alert Kind**).

## Prerequisites

- Download the `small-dot-windows-installers` artifact (`.exe` NSIS and `.msi` WiX) from the **Windows CI & Packaging** workflow, or build locally on Windows with `pnpm --filter @small-dot/desktop tauri build --bundles msi,nsis`.
- Have at least one text editor or IDE open to verify focus retention, and (for multi-monitor checks) two monitors attached with distinct positions or DPI scaling.
- Have PowerShell or `curl.exe` ready to trigger test **Alerts** against the local bridge (`http://127.0.0.1:19420/alerts` with the bearer token from tray settings, or with unauthenticated localhost enabled). For end-to-end **Reply** / quick-choice resolution checks, connect a WebSocket **Source** to `ws://127.0.0.1:19420/ws` (HTTP webhook alerts have no connected Source session to acknowledge replies).

## 1. Installer & Launch

- [ ] Install Small Dot using the `.exe` (NSIS, current-user install) and/or `.msi` (WiX) package without UAC/missing-runtime errors.
- [ ] Launch Small Dot and confirm the **Dot** appears flush at the top-center bezel of the primary monitor, with no taskbar entry (`skipTaskbar`) and a working system tray entry.
- [ ] Confirm uninstalling from Windows Settings cleanly removes the application.

## 2. `WS_EX_NOACTIVATE` Non-Focus-Stealing

- [ ] Focus an IDE or Notepad window and type continuously.
- [ ] Trigger an `input_needed` **Alert** (with quick choices) and a `task_done` **Alert** from a separate terminal.
- [ ] Confirm the **Card** expands downward from the **Dot** while keyboard focus stays in the editor (no dropped characters, no titlebar deactivation flash, no keystrokes captured by the **Card**).
- [ ] Click a quick-choice button or the Dismiss (`×`) button and confirm the **Alert** resolves without stranding focus away from the active workflow.
- [ ] Click the inline **Reply** input (or press `Ctrl+Alt+R`) and confirm keyboard focus intentionally moves into the **Reply** field so free-form text can be submitted with `Enter`.

## 3. Multi-Monitor Top-Bezel Docking & Persistence

- [ ] Drag the **Dot** horizontally along the top edge of the primary monitor and confirm it stays snapped flush to the top bezel.
- [ ] Drag the **Dot** across onto a secondary monitor (ideally at a different resolution or DPI scale such as 100% vs. 125%/150%) and confirm it snaps cleanly to that monitor's top bezel without clipping or offset drift.
- [ ] Expand a **Card** on the secondary monitor and confirm it stays within the monitor bounds (no off-screen overflow near left/right edges).
- [ ] Quit and relaunch Small Dot from the system tray and confirm the **Dot** restores on the same monitor and horizontal offset.

## 4. Native Global Hotkeys

- [ ] With a **Card** closed (idle **Dot**), press `Ctrl+Alt+1` through `Ctrl+Alt+4` and confirm those bindings are **not** captured globally while no quick-choice **Card** is open.
- [ ] Trigger an `input_needed` **Alert** with quick choices and press `Ctrl+Alt+1` (or `2`–`4`) from another foreground app; confirm the matching quick-choice **Reply** is sent and the **Alert** resolves.
- [ ] Trigger another **Alert**, press `Ctrl+Alt+X` from another app, and confirm the **Card** dismisses/collapses cleanly.
- [ ] Trigger an `input_needed` **Alert**, press `Ctrl+Alt+R` from another app, and confirm the **Card** expands and focuses the inline **Reply** input.
- [ ] Open tray settings, remap at least one global hotkey, save, and confirm the new binding triggers while the old binding no longer fires.

## 5. Windows Full-Screen Suppression & Do Not Disturb

- [ ] Put a video player, slide deck, or game into full-screen mode on the monitor hosting the **Dot**.
- [ ] Trigger an `input_needed` **Alert** and a `task_done` **Alert** while full-screen is active.
- [ ] Confirm Small Dot suppresses **Card** expansion (no overlay pops over the full-screen app) while retaining the pending **Alerts** in the queue.
- [ ] Exit full-screen mode and confirm the **Dot** shows the unread indicator and clicking/hovering opens the pending **Alerts**.
- [ ] Enable **Do Not Disturb** from the system tray, trigger a new **Alert**, and confirm **Card** expansion and chimes remain suppressed until DND is turned off.

## Verification Log

| Field                                | Value |
| ------------------------------------ | ----- |
| Windows version / build              |       |
| Monitors & DPI scaling               |       |
| Installer verified (`.exe` / `.msi`) |       |
| Commit SHA / Tag                     |       |
| Result (`PASS` / `FAIL`) & notes     |       |

## Jump to a terminal on a paired Orca host

On Windows, run `orca host list` and identify the paired environment that owns the terminal.
Set `SMALL_DOT_ORCA_ENVIRONMENT` to its name or ID for the Small Dot process. For example,
run `[Environment]::SetEnvironmentVariable('SMALL_DOT_ORCA_ENVIRONMENT', '<paired-environment>', 'User')`
in PowerShell and relaunch Small Dot with the updated environment. The Windows Orca CLI
(`orca.exe`) must be on PATH. Open the Windows Orca desktop, trigger an alert from a real
terminal on that host, then click **Jump to Orca**. Confirm the Windows desktop shows that
terminal. With the environment unset, Small Dot uses the source plugin's jump handler.
