#!/usr/bin/env bash
set -euo pipefail

if command -v cc >/dev/null 2>&1; then
  exec cc "$@"
fi
if command -v gcc >/dev/null 2>&1; then
  exec gcc "$@"
fi

exec uvx --from ziglang python -m ziglang cc "$@"
