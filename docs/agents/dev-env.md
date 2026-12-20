# Dev Environment & Verification

## Rust on Linux

- Root `Cargo.toml` sets `default-members = ["crates/small-dot-bridge"]`. Running `cargo test`, `cargo clippy -- -D warnings`, or `cargo fmt --check` at the repo root tests the pure-Rust bridge without requiring GTK/WebKit2GTK headers.
- `.cargo/config.toml` wires `x86_64-unknown-linux-gnu` to `scripts/linux-cc.sh`, which uses system `cc`/`gcc` when available and falls back to `uvx --from ziglang python -m ziglang cc`.
- `apps/desktop/src-tauri` targets Windows (`windows-latest` CI) and is not built on Linux hosts lacking GTK/WebKit2GTK dev packages. Keep testable domain/bridge logic in `crates/small-dot-bridge`.

## Orca Plugin (`packages/orca-plugin`)

- `orca` and `orca/testing` (`mountWorker`, `mockHost`) are provided by the local Orca CLI (`orca plugin test .`, `orca plugin validate . --json`, `orca plugin types .`), not npm.
- Pure-Node unit tests run without the Orca CLI via `pnpm --filter @small-dot/orca-plugin test:unit` (also executed in Windows CI).
- Always close test WebSocket servers and call `worker.deactivate()` in `finally` blocks so `node --test` exits cleanly on failure.

## Cross-Language Parity Fixtures

- `packages/protocol/fixtures/parity-vectors.json` is the single source of truth for top-edge placement math and hotkey accelerator validation across TypeScript and Rust tests. Update it whenever either rule changes.
