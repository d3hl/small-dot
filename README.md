# Small Dot

A lightweight Windows desktop companion that surfaces time-sensitive events from Orca and external bots on your monitor's top bezel and lets you respond inline—without stealing keyboard focus.

Terminology in this guide follows [`GLOSSARY.md`](./GLOSSARY.md): **Dot**, **Card**, **Alert**, **Source**, **Reply**, and **Alert Kind**.

## Features

- **Persistent top-bezel Dot**: Sits flush on the top edge of any monitor (no taskbar entry), signals idle/working/unread states, and drags horizontally across monitors with position persistence.
- **Non-focus-stealing Card**: Expands downward using `WS_EX_NOACTIVATE` so you can keep typing in your IDE or editor without losing focus.
- **Three Alert Kinds**:
  - `input_needed` — sticky alert with up to 4 quick choices and an inline **Reply** box.
  - `task_done` — completion alert that auto-collapses after a short delay.
  - `bot_message` — message alert from an Orca bot or external webhook.
- **Global hotkeys**: Respond to quick choices, focus the inline **Reply** input, or dismiss a **Card** from any foreground app.
- **Full-screen suppression & Do Not Disturb**: Automatically holds **Card** expansion and chimes over full-screen apps or when DND is enabled from the system tray, queuing **Alerts** until you're ready.
- **Built-in HTTP/WebSocket bridge**: Hosts `http://127.0.0.1:19420` by default for real-time Orca agent connections (`/ws`) and one-way webhook alerts (`/alerts`).

## Installation (Windows)

### Prebuilt installer

Download the `small-dot-windows-installers` artifact from the **Windows CI & Packaging** GitHub Actions workflow and run either:

- `.exe` — NSIS current-user installer
- `.msi` — WiX installer

### Build from source (Windows)

Requires Node.js, `pnpm@9.15.9`, Rust, and the Tauri v2 Windows prerequisites.

```powershell
pnpm install
pnpm --filter @small-dot/desktop tauri build --bundles msi,nsis
```

## Using Small Dot

### The Dot and Card

- After launch, the **Dot** appears at the top-center bezel of your primary monitor, with an icon in the system tray.
- **Drag** the **Dot** horizontally along the top edge—or across to another monitor—to reposition it. Your monitor and horizontal offset are saved and restored on relaunch.
- When an **Alert** arrives, a **Card** expands downward from the **Dot** without taking keyboard focus.
- Click a quick-choice button, click the **Reply** field to type a free-form response (`Enter` to send), or click **Dismiss** (`×`).

### Default Global Hotkeys

All bindings can be remapped from the system tray settings.

| Action                  | Default shortcut            | Behavior                                                                                       |
| ----------------------- | --------------------------- | ---------------------------------------------------------------------------------------------- |
| Select quick choice 1–4 | `Ctrl+Alt+1` – `Ctrl+Alt+4` | Sends the matching quick-choice **Reply** (only active while a quick-choice **Card** is open). |
| Focus inline Reply      | `Ctrl+Alt+R`                | Expands the **Card** (if collapsed) and moves keyboard focus to the **Reply** input.           |
| Dismiss Card            | `Ctrl+Alt+X`                | Dismisses/collapses the active **Card**.                                                       |

### System Tray & Settings

From the Small Dot system tray menu you can:

- Open **Settings** to view or copy your bridge **Bearer Token**, configure the bind host/port (default `127.0.0.1:19420`), toggle unauthenticated localhost webhooks, mute chimes, and remap global hotkeys.
- Toggle **Do Not Disturb** to suppress **Card** expansion and chimes while keeping incoming **Alerts** queued.
- **Quit** Small Dot.

> **Security:** Non-loopback connections (LAN/Tailscale) always require the generated bearer token. Keep the bind host on `127.0.0.1` unless remote hosts need direct access.

## Connecting the Orca Plugin

Small Dot ships an Orca `trusted-worker` plugin in [`packages/orca-plugin`](./packages/orca-plugin) (built to [`plugins/small-dot-bridge`](./plugins/small-dot-bridge)) that streams `agent.status.changed` events over WebSocket and routes **Replies** back to the agent session.

### Installing in Orca

Run these commands **on the Orca host where your agent sessions run**:

```bash
orca plugin catalog add d3hl/small-dot
# re-run with the --approve <fingerprint> Orca prints
orca plugin install d3hl.small-dot-bridge
# re-run with the --approve <fingerprint> Orca prints
```

> **Note:** Don't paste the bare repo URL (`https://github.com/d3hl/small-dot`) into **Install plugin → Git URL** — `orca-plugin.json` lives in `plugins/small-dot-bridge/`, not the repo root. For a direct UI install from `main`, use `https://github.com/d3hl/small-dot/tree/main/plugins/small-dot-bridge`.

To update an installed plugin after a new release:

```bash
orca plugin update d3hl.small-dot-bridge
```

### Publishing Plugin Releases

After bumping `packages/orca-plugin/orca-plugin.json` (or after `release-please` bumps it):

```bash
pnpm plugin:release
git push origin main
```

### Configuration

Configure these plugin settings in Orca:

| Setting       | Description                                        | Default                      |
| ------------- | -------------------------------------------------- | ---------------------------- |
| `bridgeUrl`   | WebSocket URL of the Small Dot bridge              | `ws://127.0.0.1:19420/ws`    |
| `bearerToken` | Shared bearer token from Small Dot's tray settings | _(always required on `/ws`)_ |

On headless Orca servers (where Orca Desktop's Plugins UI only manages local plugins), the plugin falls back to environment variables (`SMALL_DOT_BRIDGE_URL`, `SMALL_DOT_BEARER_TOKEN`) or `~/.config/small-dot/bridge.json` (override with `SMALL_DOT_CONFIG_PATH` or `XDG_CONFIG_HOME`):

```bash
mkdir -p ~/.config/small-dot
cat > ~/.config/small-dot/bridge.json <<'EOF'
{
  "bridgeUrl": "ws://127.0.0.1:19420/ws",
  "bearerToken": "YOUR_TOKEN"
}
EOF
chmod 600 ~/.config/small-dot/bridge.json
```

### Remote Orca hosts (Linux / macOS)

If Orca runs on a different machine than Windows, give it outbound access to the Windows bridge using one of:

- **SSH reverse tunnel** (keeps the bridge on loopback):
  ```bash
  ssh -R 19420:127.0.0.1:19420 user@remote-host
  ```
- **Tailscale or LAN**: Change Small Dot's bind host in tray settings and point `bridgeUrl` at `ws://<windows-host>:19420/ws` with the matching `bearerToken`.

## Sending Webhook Alerts

External scripts and bots can push **Alerts** directly to `POST /alerts`. (Webhook **Alerts** are one-way; there is no connected **Source** session to receive **Replies**.)

Include `Authorization: Bearer <token>` unless unauthenticated localhost webhooks are enabled in tray settings.

### Fields

| Field     | Required | Description                                                              |
| --------- | -------- | ------------------------------------------------------------------------ |
| `kind`    | Yes      | `input_needed`, `task_done`, or `bot_message`                            |
| `source`  | Yes      | String name (e.g. `"CI"`) or structured object `{ id, name, kind, ... }` |
| `message` | Yes      | Non-empty alert text                                                     |
| `choices` | No       | Up to 4 quick-choice objects: `[{ "id", "label", "value" }]`             |

### Examples

**curl**

```bash
curl -X POST http://127.0.0.1:19420/alerts \
  -H "Authorization: Bearer YOUR_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "kind": "input_needed",
    "source": "Deploy Bot",
    "message": "Approve production deploy?",
    "choices": [
      { "id": "approve", "label": "Approve", "value": "approve" },
      { "id": "abort", "label": "Abort", "value": "abort" }
    ]
  }'
```

**PowerShell**

```powershell
$body = @{
  kind    = "task_done"
  source  = "Build Script"
  message = "Release build finished."
} | ConvertTo-Json

Invoke-RestMethod -Method Post `
  -Uri "http://127.0.0.1:19420/alerts" `
  -Headers @{ Authorization = "Bearer YOUR_TOKEN" } `
  -ContentType "application/json" `
  -Body $body
```

## Development & Verification

Common workspace commands:

```bash
pnpm install
pnpm typecheck
pnpm test
cargo test
```

- On Linux, `cargo test` runs the pure-Rust `small-dot-bridge` crate by default (no GTK/WebKit2GTK required).
- For Orca plugin checks, Linux Rust linking, and cross-language parity fixtures, see [`docs/agents/dev-env.md`](./docs/agents/dev-env.md).
- For manual OS-level verification on Windows, use [`docs/windows-smoke-checklist.md`](./docs/windows-smoke-checklist.md).

## Repository Layout

- `apps/desktop` — Tauri v2 Windows companion app (React/TypeScript UI + Rust/Win32 host)
- `crates/small-dot-bridge` — Embedded HTTP/WebSocket bridge, alert queue, settings, placement, and hotkey logic
- `packages/orca-plugin` — Outbound Orca `trusted-worker` plugin
- `packages/protocol` — Shared TypeScript protocol schemas and cross-language parity fixtures
- `docs/adr` — Architecture decision records
