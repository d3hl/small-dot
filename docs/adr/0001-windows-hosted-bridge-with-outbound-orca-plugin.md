# Windows-hosted HTTP/WebSocket bridge with outbound Orca plugin

Orca may run locally on Windows or on a remote Linux host (such as over Tailscale, LAN, or an SSH reverse tunnel), while external bots also need a stable local endpoint to push Alerts. We decided the Windows companion app hosts the HTTP and WebSocket server (default `127.0.0.1:19420`, optionally bindable to LAN/Tailscale with a bearer token), and an Orca `trusted-worker` plugin connects outbound over WebSocket to push real-time Alerts and receive Replies.

## Considered Options

- **Orca-hosted server with Windows dialing out**: Rejected because remote Linux hosts may be behind NAT/firewalls without inbound ports, and external local bots would still need a separate listener on Windows.
- **Polling Orca CLI from Windows**: Rejected because polling adds latency, wastes CPU, and does not work cleanly across remote hosts without maintaining persistent SSH sessions.

## Consequences

- Remote Orca hosts only need outbound reachability to the Windows host (via Tailscale, LAN, or `ssh -R 19420:127.0.0.1:19420`).
- External bots and scripts can push Alerts via a simple `POST /alerts` webhook without needing Orca installed.
- Non-loopback connections require a generated shared bearer token; loopback can optionally allow unauthenticated local webhooks.
