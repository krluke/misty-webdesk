#!/usr/bin/env bash
# Local/CI checks for the misty-webdesk prototype.
# Usage:
#   scripts/check.sh
# Optional env:
#   MISTY_BIN=/path/to/misty-compositor   run --check-template webdesk
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "== template/manifest checks =="
if [ -x "$ROOT/node_modules/.bin/tsc" ]; then
  npm run --silent build:template
  npm run --silent typecheck:sdk
else
  echo "SKIP: node_modules/.bin/tsc missing (run npm install for TypeScript build)"
fi
scripts/sync-sdk.sh
node --check templates/webdesk/config.js
node --check templates/webdesk/lib/layout.js
node --check templates/webdesk/ui/webdesk/app.js
node --check templates/webdesk/ui/webdesk/background.js
node --check templates/webdesk/ui/webdesk/workspaces.js
node --check templates/webdesk/ui/webdesk/sdk.js
node --check tests/e2e/security-server.mjs
node --check tests/e2e/bridge-proxy.mjs
node --check tests/e2e/security/probe.js
node --check tests/e2e/security/template.js
node --check tests/e2e/security/providers.js
node --check tests/e2e/security/surface.js
node --check tests/e2e/security/windows.js
bash -n scripts/e2e-host.sh scripts/perf-host.sh scripts/device-verify-webdesk.sh scripts/sync-sdk.sh
node --test sdk/test.mjs tests/layout.test.mjs

if [ -x "$ROOT/host/target/debug/webdesk-host" ]; then
  # The debug binary needs the GTK/WebKit runtime libraries; run it inside the
  # provided Nix shell when available so plain `scripts/check.sh` works too.
  if command -v nix-shell >/dev/null 2>&1 && [ -f "$ROOT/host/shell.nix" ]; then
    nix-shell "$ROOT/host/shell.nix" --run \
      "$ROOT/host/target/debug/webdesk-host --check-manifest $ROOT/templates/webdesk/ui/webdesk/webdesk.json"
  elif "$ROOT/host/target/debug/webdesk-host" --version >/dev/null 2>&1; then
    "$ROOT/host/target/debug/webdesk-host" --check-manifest templates/webdesk/ui/webdesk/webdesk.json
  else
    echo "SKIP: host debug binary cannot load GTK/WebKit libs here (use host/shell.nix)"
  fi
else
  echo "SKIP: host debug binary not built (--check-manifest)"
fi

if [ -n "${MISTY_BIN:-}" ] && [ -x "${MISTY_BIN}" ]; then
  MISTY_TEMPLATE_DIR="$ROOT/templates" "$MISTY_BIN" --check-template webdesk
elif command -v misty-compositor >/dev/null 2>&1; then
  MISTY_TEMPLATE_DIR="$ROOT/templates" misty-compositor --check-template webdesk
else
  echo "SKIP: misty-compositor not found (set MISTY_BIN to check template)"
fi

echo "== host checks =="
if command -v cargo >/dev/null 2>&1 && pkg-config --exists gtk4 webkitgtk-6.0 gtk4-layer-shell-0 2>/dev/null; then
  cargo test --manifest-path "$ROOT/host/Cargo.toml" --quiet
else
  echo "SKIP: host cargo/pkg-config environment not present (run inside host/shell.nix)"
fi

echo "OK"
