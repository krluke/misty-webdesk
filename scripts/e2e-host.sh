#!/usr/bin/env bash
# Automated nested-session E2E smoke for misty-webdesk Phase 3.
#
# Requires:
#   - a parent Wayland session (WAYLAND_DISPLAY, XDG_RUNTIME_DIR)
#   - MISTY_BIN pointing to a Misty compositor binary (defaults to ../Compositor/target/debug/misty-compositor)
#   - webdesk-host binary at host/target/debug/webdesk-host or WEBDESK_HOST_BIN
#   - curl, node
# Run inside Misty's dev environment (or with a runnable MISTY_BIN) so nested
# winit Misty has EGL/Wayland libraries. Host uses WEBKIT_DISABLE_DMABUF_RENDERER=1
# because nested winit lacks parent EGL_WL_bind_wayland_display.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

MISTY_BIN="${MISTY_BIN:-$ROOT/../Compositor/target/debug/misty-compositor}"
HOST_BIN="${WEBDESK_HOST_BIN:-$ROOT/host/target/debug/webdesk-host}"
PARENT_WAYLAND="${WAYLAND_DISPLAY:-}"
RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
# Avoid ports WebKit treats as restricted (for example 4045, 4190).
PORT="${E2E_BRIDGE_PORT:-$((4500 + (RANDOM % 200)))}"
SOCKET="wayland-misty-webdesk-e2e-$$"
TOKEN="webdesk-e2e-$$-${RANDOM}"
BASE="http://127.0.0.1:$PORT"
TMP_ROOT="${TMPDIR:-/tmp/opencode}"
mkdir -p "$TMP_ROOT"
TMP="$(mktemp -d "$TMP_ROOT/misty-webdesk-e2e.XXXXXX")"
MISTY_PID=""
HOST_PID=""
SSE_PID=""
SEC_PID=""
PROXY_PID=""
FAIL_STATUS=0

for bin in "$MISTY_BIN" "$HOST_BIN"; do
  if [ ! -x "$bin" ]; then
    echo "missing executable: $bin" >&2
    exit 2
  fi
done
if [ -z "$PARENT_WAYLAND" ]; then
  echo "WAYLAND_DISPLAY is required (nested winit parent session)" >&2
  exit 2
fi
if ! command -v curl >/dev/null || ! command -v node >/dev/null; then
  echo "curl and node are required" >&2
  exit 2
fi

api() {
  local path="$1"
  curl -fsS --max-time 3 -H "X-Misty-Token: $TOKEN" "$BASE$path"
}
post() {
  local path="$1" body="$2"
  curl -fsS --max-time 3 -X POST -H "X-Misty-Token: $TOKEN" \
    -H "Content-Type: application/json" -d "$body" "$BASE$path"
}
json() {
  node -e '
    let s = "";
    process.stdin.on("data", (d) => (s += d)).on("end", () => {
      const j = JSON.parse(s);
      const path = process.argv[1].split(".");
      let v = j;
      for (const p of path) v = v == null ? undefined : v[p];
      process.stdout.write(typeof v === "object" ? JSON.stringify(v) : String(v));
    });
  ' "$1"
}
fail() {
  echo "FAIL: $1" >&2
  FAIL_STATUS=1
  exit 1
}
pass() { echo "PASS: $1"; }

report_value() {
  local key="$1" file="${2:-$TMP/report.jsonl}"
  node -e '
    const fs = require("fs");
    const key = process.argv[1];
    let value = "";
    try {
      for (const line of fs.readFileSync(process.argv[2], "utf8").split("\n")) {
        if (!line.trim()) continue;
        const entry = JSON.parse(line);
        if (entry.key === key) value = String(entry.value);
      }
    } catch (_) {}
    process.stdout.write(value);
  ' "$key" "$file"
}

check_eq() {
  local key="$1" expected="$2" actual
  actual="$(report_value "$key")"
  [ "$actual" = "$expected" ] || fail "report $key=$actual (expected $expected)"
}

check_contains() {
  local key="$1" needle="$2" actual
  actual="$(report_value "$key")"
  case "$actual" in
    *"$needle"*) ;;
    *) fail "report $key=${actual:0:160} does not contain $needle" ;;
  esac
}

webkit_descendants() {
  local root="$1" exclude="${2:-0}"
  node -e '
    const fs = require("fs");
    const root = Number(process.argv[1]);
    const exclude = Number(process.argv[2] || "0");
    const procs = new Map();
    for (const name of fs.readdirSync("/proc")) {
      if (!/^[0-9]+$/.test(name)) continue;
      try {
        const stat = fs.readFileSync(`/proc/${name}/stat`, "utf8");
        const rest = stat.slice(stat.lastIndexOf(")") + 2).trim().split(/\s+/);
        procs.set(Number(name), Number(rest[1]));
      } catch (_) {}
    }
    const tree = new Set([root]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const [pid, ppid] of procs) {
        if (!tree.has(pid) && tree.has(ppid)) { tree.add(pid); changed = true; }
      }
    }
    for (const pid of tree) {
      if (pid === root || pid === exclude) continue;
      try {
        const comm = fs.readFileSync(`/proc/${pid}/comm`, "utf8").trim();
        if (comm.startsWith("WebKitWebProces")) process.stdout.write(String(pid) + "\n");
      } catch (_) {}
    }
  ' "$root" "$exclude"
}

check_child_token_isolation() {
  local root="$1" token="$2"
  HOST_ROOT="$root" BRIDGE_TOKEN="$token" node <<'NODE'
const fs = require("fs");
const root = Number(process.env.HOST_ROOT);
const token = process.env.BRIDGE_TOKEN;
const procs = new Map();
for (const name of fs.readdirSync("/proc")) {
  if (!/^[0-9]+$/.test(name)) continue;
  try {
    const stat = fs.readFileSync(`/proc/${name}/stat`, "utf8");
    const rest = stat.slice(stat.lastIndexOf(")") + 2).trim().split(/\s+/);
    procs.set(Number(name), Number(rest[1]));
  } catch (_) {}
}
const tree = new Set([root]);
let changed = true;
while (changed) {
  changed = false;
  for (const [pid, ppid] of procs) {
    if (!tree.has(pid) && tree.has(ppid)) { tree.add(pid); changed = true; }
  }
}
let webkit = 0;
const leaks = [];
for (const pid of tree) {
  if (pid === root) continue;
  let cmd = "";
  let env = "";
  try { cmd = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").replace(/\0/g, " "); } catch (_) {}
  try { env = fs.readFileSync(`/proc/${pid}/environ`, "utf8"); } catch (_) {}
  if (cmd.includes(token) || env.includes(token)) leaks.push(pid);
  if (/WebKit(WebProcess|NetworkProcess)/.test(cmd)) webkit++;
}
if (leaks.length > 0) {
  console.error(`bridge token inherited by child process(es): ${leaks.join(",")}`);
  process.exit(1);
}
if (webkit < 1) {
  console.error("no WebKit child processes found under host");
  process.exit(1);
}
console.log(`webkit_children=${webkit}`);
NODE
}

cleanup() {
  local status=$?
  trap - EXIT INT TERM
  [ -n "$SSE_PID" ] && kill "$SSE_PID" 2>/dev/null || true
  [ -n "$PROXY_PID" ] && kill "$PROXY_PID" 2>/dev/null || true
  [ -n "$SEC_PID" ] && kill "$SEC_PID" 2>/dev/null || true
  [ -n "$HOST_PID" ] && kill "$HOST_PID" 2>/dev/null || true
  [ -n "$MISTY_PID" ] && kill "$MISTY_PID" 2>/dev/null || true
  wait 2>/dev/null || true
  rm -f "$RUNTIME_DIR/$SOCKET" "$RUNTIME_DIR/$SOCKET.lock"
  if [ "$status" -ne 0 ] || [ "${E2E_KEEP:-0}" = "1" ]; then
    echo "--- logs kept in $TMP ---" >&2
    [ -f "$TMP/misty.log" ] && tail -40 "$TMP/misty.log" >&2 || true
    [ -f "$TMP/host.log" ] && tail -40 "$TMP/host.log" >&2 || true
    [ -f "$TMP/security-host.log" ] && tail -60 "$TMP/security-host.log" >&2 || true
    [ -f "$TMP/reconnect-host.log" ] && tail -40 "$TMP/reconnect-host.log" >&2 || true
    [ -f "$TMP/report.jsonl" ] && tail -40 "$TMP/report.jsonl" >&2 || true
  else
    rm -rf "$TMP"
  fi
}
trap cleanup EXIT INT TERM

echo "== start nested Misty ($SOCKET, bridge :$PORT) =="
XDG_RUNTIME_DIR="$RUNTIME_DIR" \
WAYLAND_DISPLAY="$PARENT_WAYLAND" \
MISTY_BACKEND=winit \
MISTY_SOCKET="$SOCKET" \
MISTY_BRIDGE_PORT="$PORT" \
MISTY_BRIDGE_TOKEN="$TOKEN" \
MISTY_TEMPLATE_DIR="$ROOT/templates" \
MISTY_NO_FULLSCREEN=1 \
MISTY_CONFIG_WATCH=0 \
MISTY_NO_XWAYLAND=1 \
XDG_STATE_HOME="$TMP/state" \
"$MISTY_BIN" --template webdesk >"$TMP/misty.log" 2>&1 &
MISTY_PID=$!

ready=0
for _ in $(seq 1 100); do
  if curl -fsS --max-time 1 -H "X-Misty-Token: $TOKEN" "$BASE/api/version" >/dev/null 2>&1; then
    ready=1
    break
  fi
  kill -0 "$MISTY_PID" 2>/dev/null || fail "nested Misty exited early"
  sleep 0.1
done
[ "$ready" = 1 ] || fail "bridge did not become ready"
pass "nested Misty bridge ready"

active="$(api /api/templates | json active)"
[ "$active" = "webdesk" ] || fail "active template is $active"
pass "active template is webdesk"
initial="$(api /api/template/state)"
mode="$(printf '%s' "$initial" | json state.layout.mode)"
[ "$mode" = "columns" ] || fail "initial layout mode is $mode"
pass "template publishes initial layout state (columns)"

echo "== start webdesk-host =="
env -u GTK_IM_MODULE -u QT_IM_MODULE -u XMODIFIERS \
  -u LD_LIBRARY_PATH -u __EGL_VENDOR_LIBRARY_DIRS -u LIBGL_DRIVERS_PATH \
  XDG_RUNTIME_DIR="$RUNTIME_DIR" \
  WAYLAND_DISPLAY="$SOCKET" \
  XDG_STATE_HOME="$TMP/host-state" \
  XDG_CACHE_HOME="$TMP/host-cache" \
  MISTY_BRIDGE_PORT="$PORT" \
  MISTY_BRIDGE_TOKEN="$TOKEN" \
  WEBKIT_DISABLE_DMABUF_RENDERER=1 \
  WEBDESK_DEBUG=1 \
  "$HOST_BIN" >"$TMP/host.log" 2>&1 &
HOST_PID=$!

layers=""
for _ in $(seq 1 150); do
  kill -0 "$HOST_PID" 2>/dev/null || fail "webdesk-host exited early"
  layers="$(api /api/layers || true)"
  if printf '%s' "$layers" | node -e '
    let s = ""; process.stdin.on("data", d => s += d).on("end", () => {
      try {
        const l = JSON.parse(s);
        const bg = l.find(x => x.namespace === "webdesk-background");
        const panel = l.find(x => x.namespace === "webdesk-panel");
        process.exit(bg && panel && panel.h === 40 && panel.exclusive_zone === 40 ? 0 : 1);
      } catch { process.exit(1); }
    });'; then
    break
  fi
  sleep 0.1
done
printf '%s' "$layers" | node -e '
  let s = ""; process.stdin.on("data", d => s += d).on("end", () => {
    try {
      const l = JSON.parse(s);
      const bg = l.find(x => x.namespace === "webdesk-background");
      const panel = l.find(x => x.namespace === "webdesk-panel");
      process.exit(bg && panel && panel.layer === "top" && panel.h === 40 && panel.exclusive_zone === 40 ? 0 : 1);
    } catch { process.exit(1); }
  });' || fail "expected background + panel layer surfaces: $layers"
pass "host creates background + top panel layer surfaces"
usable_y="$(api /api/outputs | json 0.usableY)"
[ "$usable_y" = "40" ] || fail "usable area did not reserve panel height (usableY=$usable_y)"
pass "panel exclusive zone updates usable area (usableY=40)"

# Let WebKit load the panel page before triggering interactions.
sleep 2
if grep -q 'CONSOLE SECURITY ERROR' "$TMP/host.log"; then
  fail "reference UI triggered a CSP/security console error"
fi
pass "reference panel loads under production CSP without security errors"
[ -d "$TMP/host-state/misty-webdesk/webkit-data" ] || fail "dedicated WebKit data directory missing"
[ -d "$TMP/host-cache/misty-webdesk/webkit-cache" ] || fail "dedicated WebKit cache directory missing"
grep -q 'WebKit profile data=' "$TMP/host.log" || fail "host did not report dedicated WebKit profile"
pass "host uses dedicated WebKit profile data/cache directories"
curl -fsS --max-time 3 "$BASE/ui/webdesk/app.js" -D "$TMP/ui.headers" -o /dev/null
grep -qi '^Cache-Control: no-cache' "$TMP/ui.headers" || fail "missing /ui Cache-Control"
grep -qi '^X-Content-Type-Options: nosniff' "$TMP/ui.headers" || fail "missing /ui nosniff"
grep -qi '^Content-Type: text/javascript' "$TMP/ui.headers" || fail "missing /ui JS MIME"
pass "Misty /ui serves JS with no-cache/nosniff headers"

echo "== SSE + Template control channel =="
curl -fsSN --max-time 10 -H "X-Misty-Token: $TOKEN" "$BASE/events" >"$TMP/sse.log" 2>/dev/null &
SSE_PID=$!
sleep 0.4
post /api/template/event '{"name":"layout.set","payload":{"mode":"grid","gap":20}}' >/dev/null
for _ in $(seq 1 50); do
  state="$(api /api/template/state || true)"
  mode="$(printf '%s' "$state" | json state.layout.mode 2>/dev/null || true)"
  gap="$(printf '%s' "$state" | json state.layout.gap 2>/dev/null || true)"
  [ "$mode" = "grid" ] && [ "$gap" = "20" ] && break
  sleep 0.1
done
[ "$mode" = "grid" ] && [ "$gap" = "20" ] || fail "layout.set event not applied (mode=$mode gap=$gap)"
post /api/template/event '{"name":"layout.cycle","payload":null}' >/dev/null
for _ in $(seq 1 50); do
  state="$(api /api/template/state || true)"
  mode="$(printf '%s' "$state" | json state.layout.mode 2>/dev/null || true)"
  [ "$mode" = "master" ] && break
  sleep 0.1
done
[ "$mode" = "master" ] || fail "layout.cycle did not advance to master (mode=$mode)"
grep -q '"type":"template-state"' "$TMP/sse.log" || fail "SSE did not deliver template-state"
pass "Template events update state/revision and are delivered via SSE"

post /api/workspace '{"index":1}' >/dev/null
for _ in $(seq 1 50); do
  if grep -q '"type":"state-changed"' "$TMP/sse.log"; then
    break
  fi
  sleep 0.1
done
grep -q '"type":"state-changed"' "$TMP/sse.log" || fail "SSE did not deliver state-changed"
pass "state-changed notification emitted for workspace change"
kill "$SSE_PID" 2>/dev/null || true
SSE_PID=""

echo "== crash isolation =="
kill "$HOST_PID" 2>/dev/null || true
wait "$HOST_PID" 2>/dev/null || true
HOST_PID=""
for _ in $(seq 1 50); do
  layers="$(api /api/layers || true)"
  if ! printf '%s' "$layers" | grep -q 'webdesk-panel'; then break; fi
  sleep 0.1
done
if printf '%s' "$layers" | grep -q 'webdesk-panel'; then
  fail "layer surfaces remained after host death: $layers"
fi
errors="$(api /api/errors)"
count="$(printf '%s' "$errors" | json count)"
[ "$count" = "0" ] || fail "Misty errors after host death: $errors"
pass "killing host removes surfaces while Misty stays healthy (errors=0)"

# Restart host once and verify it recovers.
env -u GTK_IM_MODULE -u QT_IM_MODULE -u XMODIFIERS \
  -u LD_LIBRARY_PATH -u __EGL_VENDOR_LIBRARY_DIRS -u LIBGL_DRIVERS_PATH \
  XDG_RUNTIME_DIR="$RUNTIME_DIR" \
  WAYLAND_DISPLAY="$SOCKET" \
  XDG_STATE_HOME="$TMP/host-state" \
  XDG_CACHE_HOME="$TMP/host-cache" \
  MISTY_BRIDGE_PORT="$PORT" \
  MISTY_BRIDGE_TOKEN="$TOKEN" \
  WEBKIT_DISABLE_DMABUF_RENDERER=1 \
  "$HOST_BIN" >>"$TMP/host.log" 2>&1 &
HOST_PID=$!
for _ in $(seq 1 150); do
  layers="$(api /api/layers || true)"
  if printf '%s' "$layers" | grep -q 'webdesk-panel'; then break; fi
  sleep 0.1
done
printf '%s' "$layers" | grep -q 'webdesk-panel' || fail "host restart did not recreate panel"
pass "host restart recreates layer surfaces"

echo "== web process crash recovery =="
webkit_pid="$(webkit_descendants "$HOST_PID")"
[ -n "$webkit_pid" ] || fail "no WebKitWebProcess descendant found under host $HOST_PID"
first_webkit="$(printf '%s\n' "$webkit_pid" | head -1)"
kill -9 "$first_webkit" 2>/dev/null || true
new_webkit=""
for _ in $(seq 1 100); do
  kill -0 "$HOST_PID" 2>/dev/null || fail "webdesk-host exited after WebKitWebProcess crash"
  if grep -q 'web process terminated' "$TMP/host.log" 2>/dev/null; then
    new_webkit="$(webkit_descendants "$HOST_PID" "$first_webkit")"
    [ -n "$new_webkit" ] && break
  fi
  sleep 0.1
done
grep -q 'web process terminated' "$TMP/host.log" || fail "host did not observe WebKitWebProcess crash"
[ -n "$new_webkit" ] || fail "WebKitWebProcess did not respawn after crash"
layers="$(api /api/layers || true)"
printf '%s' "$layers" | grep -q 'webdesk-panel' || fail "panel disappeared after WebKitWebProcess crash"
pass "killing WebKitWebProcess reloads the view while the host and panel survive"

echo "== security probe: token isolation, CSP, navigation, capabilities =="
kill "$HOST_PID" 2>/dev/null || true
wait "$HOST_PID" 2>/dev/null || true
HOST_PID=""
for _ in $(seq 1 50); do
  layers="$(api /api/layers || true)"
  if ! printf '%s' "$layers" | grep -q 'webdesk-panel'; then break; fi
  sleep 0.1
done

SEC_PORT=$((PORT + 11))
SEC_BASE="http://127.0.0.1:$SEC_PORT"
: >"$TMP/report.jsonl"
: >"$TMP/requests.log"
node "$ROOT/tests/e2e/security-server.mjs" \
  --port "$SEC_PORT" --report "$TMP/report.jsonl" --requests "$TMP/requests.log" \
  >"$TMP/security-server.log" 2>&1 &
SEC_PID=$!
sec_ready=0
for _ in $(seq 1 50); do
  if curl -fsS --max-time 1 "$SEC_BASE/probe.html" >/dev/null 2>&1; then
    sec_ready=1
    break
  fi
  sleep 0.1
done
[ "$sec_ready" = 1 ] || fail "security probe server did not start"
# Clear the readiness request so only page traffic remains in requests.log.
: >"$TMP/requests.log"

env -u GTK_IM_MODULE -u QT_IM_MODULE -u XMODIFIERS \
  -u LD_LIBRARY_PATH -u __EGL_VENDOR_LIBRARY_DIRS -u LIBGL_DRIVERS_PATH \
  XDG_RUNTIME_DIR="$RUNTIME_DIR" \
  WAYLAND_DISPLAY="$SOCKET" \
  XDG_STATE_HOME="$TMP/host-state" \
  XDG_CACHE_HOME="$TMP/host-cache" \
  MISTY_BRIDGE_PORT="$PORT" \
  MISTY_BRIDGE_TOKEN="$TOKEN" \
  WEBKIT_DISABLE_DMABUF_RENDERER=1 \
  WEBDESK_DEBUG=1 \
  "$HOST_BIN" \
  --manifest "$ROOT/tests/e2e/security/manifest.json" \
  --ui-base "$SEC_BASE/" >"$TMP/security-host.log" 2>&1 &
HOST_PID=$!

for _ in $(seq 1 150); do
  kill -0 "$HOST_PID" 2>/dev/null || fail "security host exited early"
  layers="$(api /api/layers || true)"
  if printf '%s' "$layers" | grep -q 'webdesk-probe' && \
     printf '%s' "$layers" | grep -q 'webdesk-template-probe' && \
     printf '%s' "$layers" | grep -q 'webdesk-providers-probe' && \
     printf '%s' "$layers" | grep -q 'webdesk-surface-probe' && \
     printf '%s' "$layers" | grep -q 'webdesk-windows-probe'; then
    break
  fi
  sleep 0.1
done
printf '%s' "$layers" | grep -q 'webdesk-probe' || fail "probe layer surface missing: $layers"
printf '%s' "$layers" | grep -q 'webdesk-template-probe' || fail "template-probe layer surface missing: $layers"
printf '%s' "$layers" | grep -q 'webdesk-providers-probe' || fail "providers-probe layer surface missing: $layers"
printf '%s' "$layers" | grep -q 'webdesk-surface-probe' || fail "surface-probe layer surface missing: $layers"
printf '%s' "$layers" | grep -q 'webdesk-windows-probe' || fail "windows-probe layer surface missing: $layers"

for _ in $(seq 1 200); do
  kill -0 "$HOST_PID" 2>/dev/null || fail "security host exited while probes ran"
  if [ "$(report_value probe-done)" = "1" ] && \
     [ "$(report_value template-done)" = "1" ] && \
     [ "$(report_value providers-done)" = "1" ] && \
     [ "$(report_value surface-probe-done)" = "1" ] && \
     [ "$(report_value windows-done)" = "1" ]; then
    break
  fi
  sleep 0.1
done
[ "$(report_value probe-done)" = "1" ] || fail "security probe did not finish"
[ "$(report_value template-done)" = "1" ] || fail "template probe did not finish"
[ "$(report_value providers-done)" = "1" ] || fail "providers probe did not finish"
[ "$(report_value surface-probe-done)" = "1" ] || fail "surface probe did not finish"
[ "$(report_value windows-done)" = "1" ] || fail "windows probe did not finish"

check_eq bootstrap present
check_eq ready resolved
check_eq surface-id probe
check_eq probe-providers-field absent
check_contains baseline-snapshot 'ok:'
check_contains baseline-host-info 'ok:'
check_contains baseline-host-info '"bridge":"connected"'
check_contains baseline-surface-list 'ok:'
for key in denied-template denied-windows denied-stats denied-surface denied-providers denied-windows-setflags denied-windows-move denied-windows-resize denied-unknown denied-eval denied-raw denied-root; do
  check_eq "$key" err:forbidden
done
check_eq csp-fetch blocked
check_eq canvas2d ok
webgl_value="$(report_value webgl)"
echo "INFO: canvas/webgl probe: $webgl_value"
case "$webgl_value" in
  ok:*) ;;
  *) fail "WebGL context unavailable in nested host probe: $webgl_value" ;;
esac
check_eq webgl-clear 0,255,0,255
check_eq geo-permission denied:1
check_eq dialog-confirm dismissed
check_eq dialog-alert returned
check_eq file-chooser-attempt done
check_eq oversize-message dropped
check_contains rate-limit 'limited:'
check_contains nav-before "$SEC_BASE/probe.html"
check_eq nav-after "$SEC_BASE"
pass "capability allowlist/denials, parameter limits, CSP, and rate limit enforced"

if grep -q '^/fetch-probe$' "$TMP/requests.log"; then
  fail "CSP did not block page fetch (request reached server)"
fi
for marker in \
  "blocked navigation outside ui base" \
  "blocked script dialog" \
  "denied method" \
  "denied capability" \
  "dropped oversized page message" \
  "rate limited invocation"; do
  grep -q "$marker" "$TMP/security-host.log" || fail "security host log missing marker: $marker"
done
pass "navigation/new-window/dialog/CSP/fetch denials observed in host diagnostics"

check_eq template-bootstrap present
check_eq template-surface-id template-probe
check_contains allowed-template 'ok:'
check_eq template-invalid-empty-name err:invalid-params
check_eq template-denied-windows err:forbidden
check_eq template-denied-stats err:forbidden
for _ in $(seq 1 50); do
  state="$(api /api/template/state || true)"
  mode="$(printf '%s' "$state" | json state.layout.mode 2>/dev/null || true)"
  gap="$(printf '%s' "$state" | json state.layout.gap 2>/dev/null || true)"
  [ "$mode" = "master" ] && [ "$gap" = "31" ] && break
  sleep 0.1
done
[ "$mode" = "master" ] && [ "$gap" = "31" ] || fail "allowed template.command did not update state (mode=$mode gap=$gap)"
pass "surface with template capability updates Template state; invalid params rejected"

check_eq providers-surface-id providers-probe
check_eq provider-file-status ok
file_value="$(report_value provider-file-value)"
case "$file_value" in
  ""|none) fail "provider-file-value is empty" ;;
  *) ;;
esac
check_eq provider-echo-status ok
check_eq provider-echo-value '{"answer":42}'
check_eq provider-list-count 2
check_eq provider-missing not-found
check_eq provider-invalid invalid-params
check_eq provider-state-push present
check_eq host-diagnostics present
check_eq host-diagnostics-rpc present
check_eq surface-cache-hidden-flag true
check_eq surface-cache-reuses-view yes
check_eq surface-cache-shown-flag false
check_eq surface-visibility-events hidden,visible
check_eq surface-probe-hidden 1
check_eq surface-cache-expired removed
check_eq surface-cache-recreated yes
check_eq surface-probe-recreated 1
pass "hidden surface cache reuses views, emits visibility events, and expires/recreates after hiddenCacheMs"

check_eq windows-surface-id windows-probe
check_eq windows-setflags-invalid err:invalid-params
check_eq windows-setflags-invalid-rect err:invalid-params
check_eq windows-setflags-missing err:not-found
check_eq windows-move-missing err:not-found
check_eq windows-resize-missing err:not-found
check_eq windows-resize-invalid err:invalid-params
check_eq windows-move-unknown-param err:invalid-params
pass "windows.* management methods validate parameters and require live windows"

if grep -Fq "$TOKEN" "$TMP/report.jsonl"; then
  fail "bridge token appeared in page-visible scan data"
fi
if grep -Fq "$TOKEN" "$TMP/security-host.log"; then
  fail "bridge token appeared in host logs"
fi
child_check="$(check_child_token_isolation "$HOST_PID" "$TOKEN")" || fail "child token isolation failed"
printf '%s\n' "$child_check"
pass "token is absent from page DOM/JS/storage/URLs, logs, and WebKit child environments"

kill "$HOST_PID" 2>/dev/null || true
wait "$HOST_PID" 2>/dev/null || true
HOST_PID=""
kill "$SEC_PID" 2>/dev/null || true
wait "$SEC_PID" 2>/dev/null || true
SEC_PID=""

echo "== bridge event stream reconnect =="
PROXY_PORT=$((PORT + 12))
PROXY_BASE="http://127.0.0.1:$PROXY_PORT"
: >"$TMP/proxy.log"
node "$ROOT/tests/e2e/bridge-proxy.mjs" \
  --port "$PROXY_PORT" --upstream "$BASE" --log "$TMP/proxy.log" --drop-ms 700 \
  >"$TMP/proxy.out" 2>&1 &
PROXY_PID=$!
proxy_ready=0
for _ in $(seq 1 50); do
  if curl -fsS --max-time 1 -H "X-Misty-Token: $TOKEN" "$PROXY_BASE/api/version" >/dev/null 2>&1; then
    proxy_ready=1
    break
  fi
  sleep 0.1
done
[ "$proxy_ready" = 1 ] || fail "bridge proxy did not start"

env -u GTK_IM_MODULE -u QT_IM_MODULE -u XMODIFIERS \
  -u LD_LIBRARY_PATH -u __EGL_VENDOR_LIBRARY_DIRS -u LIBGL_DRIVERS_PATH \
  XDG_RUNTIME_DIR="$RUNTIME_DIR" \
  WAYLAND_DISPLAY="$SOCKET" \
  XDG_STATE_HOME="$TMP/host-state" \
  XDG_CACHE_HOME="$TMP/host-cache" \
  MISTY_BRIDGE_URL="$PROXY_BASE" \
  MISTY_BRIDGE_PORT="$PORT" \
  MISTY_BRIDGE_TOKEN="$TOKEN" \
  WEBKIT_DISABLE_DMABUF_RENDERER=1 \
  "$HOST_BIN" >"$TMP/reconnect-host.log" 2>&1 &
HOST_PID=$!

for _ in $(seq 1 150); do
  kill -0 "$HOST_PID" 2>/dev/null || fail "reconnect host exited early"
  layers="$(api /api/layers || true)"
  if printf '%s' "$layers" | grep -q 'webdesk-panel'; then break; fi
  sleep 0.1
done
printf '%s' "$layers" | grep -q 'webdesk-panel' || fail "reconnect host did not create panel"

connected=0
for _ in $(seq 1 150); do
  kill -0 "$HOST_PID" 2>/dev/null || fail "reconnect host exited after SSE drop"
  connected="$(grep -c 'bridge event stream connected' "$TMP/reconnect-host.log" 2>/dev/null || true)"
  [ "${connected:-0}" -ge 2 ] && break
  sleep 0.1
done
[ "${connected:-0}" -ge 2 ] || fail "host did not reconnect SSE stream after drop (connections=$connected)"
sleep 0.5
windows_before="$(grep -c ' /api/windows$' "$TMP/proxy.log" 2>/dev/null || true)"
post /api/template/event '{"name":"layout.set","payload":{"mode":"grid","gap":18}}' >/dev/null
for _ in $(seq 1 60); do
  state="$(api /api/template/state || true)"
  mode="$(printf '%s' "$state" | json state.layout.mode 2>/dev/null || true)"
  gap="$(printf '%s' "$state" | json state.layout.gap 2>/dev/null || true)"
  [ "$mode" = "grid" ] && [ "$gap" = "18" ] && break
  sleep 0.1
done
[ "$mode" = "grid" ] && [ "$gap" = "18" ] || fail "bridge proxy template event not applied"
windows_after="$windows_before"
for _ in $(seq 1 50); do
  windows_after="$(grep -c ' /api/windows$' "$TMP/proxy.log" 2>/dev/null || true)"
  [ "${windows_after:-0}" -gt "${windows_before:-0}" ] && break
  sleep 0.1
done
[ "${windows_after:-0}" -gt "${windows_before:-0}" ] || fail "host did not refresh state after reconnect/event"
pass "host reconnects SSE after stream drops and keeps syncing state"

kill "$HOST_PID" 2>/dev/null || true
wait "$HOST_PID" 2>/dev/null || true
HOST_PID=""
kill "$PROXY_PID" 2>/dev/null || true
wait "$PROXY_PID" 2>/dev/null || true
PROXY_PID=""

echo "E2E OK"
trap - EXIT INT TERM
cleanup
exit 0
