#!/usr/bin/env bash
# Copy the canonical SDK build into the reference template's static UI.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cp "$ROOT/sdk/misty-webdesk-sdk.js" "$ROOT/templates/webdesk/ui/webdesk/sdk.js"
echo "synced sdk/misty-webdesk-sdk.js -> templates/webdesk/ui/webdesk/sdk.js"
