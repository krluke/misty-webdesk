#!/usr/bin/env bash
# Read-only verification for a running Misty WebDesk session on the real DRM
# device. Run this from a terminal inside the session, or over SSH with the
# same user / XDG_RUNTIME_DIR. It never starts/stops compositors, never calls
# sudo, and never prints the bridge token.
#
# Optional environment:
#   MISTY_BRIDGE_PORT=3939      Misty bridge port
#   WEBDESK_TEMPLATE=webdesk    expected active template
#   EXPECT_OUTPUTS=1            fail if fewer outputs are connected
#   EXPECT_SCALE=1.0            fail unless any output reports this scale
#   EXPECT_FCITX5=1             fail unless fcitx5 is running
set -euo pipefail

RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
PORT="${MISTY_BRIDGE_PORT:-3939}"
BASE="http://127.0.0.1:$PORT"
EXPECTED_TEMPLATE="${WEBDESK_TEMPLATE:-webdesk}"
TOKEN_FILE="$RUNTIME_DIR/misty-bridge-token"
FAILS=0
WARNS=0

fail() { echo "FAIL: $1" >&2; FAILS=$((FAILS + 1)); }
warn() { echo "WARN: $1" >&2; WARNS=$((WARNS + 1)); }
pass() { echo "PASS: $1"; }
info() { echo "INFO: $1"; }

for cmd in curl node; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "FAIL: missing required command: $cmd" >&2
    exit 2
  fi
done

TOKEN=""
if [ -n "${MISTY_BRIDGE_TOKEN:-}" ]; then
  TOKEN="$MISTY_BRIDGE_TOKEN"
elif [ -r "$TOKEN_FILE" ]; then
  TOKEN="$(cat "$TOKEN_FILE")"
else
  fail "bridge token unavailable (set MISTY_BRIDGE_TOKEN or provide readable $TOKEN_FILE)"
  exit 1
fi
if [ -z "$TOKEN" ]; then
  fail "bridge token is empty"
  exit 1
fi

api() {
  local path="$1"
  curl -fsS --max-time 3 -H "X-Misty-Token: $TOKEN" "$BASE$path"
}

echo "== session/environment =="
info "user=$(id -un) runtime=$RUNTIME_DIR bridge=$BASE"
if [ -f "$TOKEN_FILE" ]; then
  mode="$(stat -c '%a' "$TOKEN_FILE" 2>/dev/null || echo unknown)"
  info "token file mode=$mode"
  if [ "$mode" != "600" ]; then
    warn "token file mode is $mode (expected 600)"
  fi
fi
if [ -z "${WAYLAND_DISPLAY:-}" ]; then
  for sock in "$RUNTIME_DIR"/wayland-misty-*; do
    if [ -S "$sock" ]; then
      WAYLAND_DISPLAY="$(basename "$sock")"
      break
    fi
  done
fi
if [ -n "${WAYLAND_DISPLAY:-}" ]; then
  if [ -S "$RUNTIME_DIR/$WAYLAND_DISPLAY" ]; then
    pass "Wayland session socket present: $WAYLAND_DISPLAY"
  else
    warn "WAYLAND_DISPLAY=$WAYLAND_DISPLAY but $RUNTIME_DIR/$WAYLAND_DISPLAY is not a socket"
  fi
else
  warn "could not find a wayland-misty-* socket in $RUNTIME_DIR"
fi

echo "== Misty bridge =="
version="$(api /api/version || true)"
if [ -z "$version" ]; then
  fail "bridge API did not answer at $BASE (is the Misty session active?)"
  exit 1
fi
printf '%s' "$version" | node -e '
  let s = ""; process.stdin.on("data", d => s += d).on("end", () => {
    const j = JSON.parse(s);
    console.log(`INFO: misty api=${j.api} apiVersion=${j.apiVersion} compositor=${j.compositor}`);
    process.exit(j.api === "1" ? 0 : 1);
  });' || fail "unexpected Misty API major"
if [ "$FAILS" -eq 0 ]; then pass "Misty bridge API reachable (token not printed)"; fi

templates="$(api /api/templates || true)"
active="$(printf '%s' "$templates" | node -e '
  let s = ""; process.stdin.on("data", d => s += d).on("end", () => {
    try { process.stdout.write(String(JSON.parse(s).active ?? "")); } catch {}
  });' 2>/dev/null || true)"
if [ "$active" = "$EXPECTED_TEMPLATE" ]; then
  pass "active template is $active"
else
  fail "active template is '$active' (expected $EXPECTED_TEMPLATE)"
fi

template_state="$(api /api/template/state || true)"
if printf '%s' "$template_state" | node -e '
  let s = ""; process.stdin.on("data", d => s += d).on("end", () => {
    try {
      const j = JSON.parse(s);
      const layout = j.state && j.state.layout;
      process.exit(layout && typeof layout.mode === "string" ? 0 : 1);
    } catch { process.exit(1); }
  });'; then
  pass "Template publishes layout state"
else
  fail "Template state missing layout.mode: $template_state"
fi

echo "== outputs and layer surfaces =="
outputs="$(api /api/outputs || true)"
printf '%s' "$outputs" | node -e '
  const expected = process.env.EXPECT_OUTPUTS ? Number(process.env.EXPECT_OUTPUTS) : 0;
  const expectScale = process.env.EXPECT_SCALE || "";
  let s = ""; process.stdin.on("data", d => s += d).on("end", () => {
    try {
      const list = JSON.parse(s);
      let failed = false;
      if (!Array.isArray(list) || list.length === 0) { console.error("FAIL: no outputs reported"); process.exit(1); }
      if (expected && list.length < expected) { console.error(`FAIL: only ${list.length} output(s), expected >= ${expected}`); failed = true; }
      if (expectScale && !list.some(o => String(o.scale).startsWith(expectScale))) { console.error(`FAIL: no output with scale ${expectScale}`); failed = true; }
      for (const o of list) {
        console.log(`INFO: output ${o.name} ${o.w}x${o.h} scale=${o.scale} usableY=${o.usableY} usableH=${o.usableH} active=${o.active}`);
        if (!(Number(o.usableY) > 0)) { console.error(`FAIL: output ${o.name} usableY not reserved by panel: ${o.usableY}`); failed = true; }
      }
      process.exit(failed ? 1 : 0);
    } catch (e) { console.error("FAIL: invalid /api/outputs JSON:", e.message); process.exit(1); }
  });' && pass "outputs report panel usable area" || fail "output/scale check failed"

layers="$(api /api/layers || true)"
printf '%s' "$layers" | node -e '
  let s = ""; process.stdin.on("data", d => s += d).on("end", () => {
    try {
      const list = JSON.parse(s);
      const bg = list.filter(x => x.namespace === "webdesk-background");
      const panel = list.filter(x => x.namespace === "webdesk-panel");
      const overlay = list.filter(x => x.namespace === "webdesk-overlay");
      console.log(`INFO: layers background=${bg.length} panel=${panel.length} overlay=${overlay.length}`);
      let failed = false;
      if (bg.length < 1) { console.error("FAIL: webdesk-background surface missing"); failed = true; }
      if (panel.length < 1) { console.error("FAIL: webdesk-panel surface missing"); failed = true; }
      for (const p of panel) {
        if (p.layer !== "top") { console.error(`FAIL: panel layer is ${p.layer}`); failed = true; }
        if (Number(p.exclusive_zone) !== 40) { console.error(`FAIL: panel exclusive_zone is ${p.exclusive_zone} (expected 40)`); failed = true; }
        if (Number(p.h) !== 40) { console.error(`FAIL: panel height is ${p.h} (expected 40)`); failed = true; }
      }
      process.exit(failed ? 1 : 0);
    } catch (e) { console.error("FAIL: invalid /api/layers JSON:", e.message); process.exit(1); }
  });' && pass "reference background + top panel surfaces present" || fail "layer surface check failed"

echo "== host process tree / token and DMA-BUF isolation =="
HOST_PID="$(pgrep -u "$(id -u)" -x webdesk-host 2>/dev/null | head -1 || true)"
if [ -z "$HOST_PID" ]; then
  fail "webdesk-host process not found for user $(id -un)"
else
  pass "webdesk-host running pid=$HOST_PID"
  if tr '\0' '\n' <"/proc/$HOST_PID/environ" 2>/dev/null | grep -qx 'WEBKIT_DISABLE_DMABUF_RENDERER=1'; then
    fail "host runs with WEBKIT_DISABLE_DMABUF_RENDERER=1 (must use default DMA-BUF in production)"
  else
    pass "host uses default WebKit DMA-BUF renderer (no disable flag)"
  fi
  STATE_BASE="${XDG_STATE_HOME:-$HOME/.local/state}"
  CACHE_BASE="${XDG_CACHE_HOME:-$HOME/.cache}"
  if [ -d "$STATE_BASE/misty-webdesk/webkit-data" ] && [ -d "$CACHE_BASE/misty-webdesk/webkit-cache" ]; then
    pass "dedicated WebKit profile directories present"
  else
    fail "dedicated WebKit profile directories missing (old host binary?)"
  fi
  if tr '\0' ' ' <"/proc/$HOST_PID/cmdline" 2>/dev/null | grep -Fq -- "$TOKEN"; then
    fail "bridge token appears in host command line"
  fi
  if HOST_ROOT="$HOST_PID" BRIDGE_TOKEN="$TOKEN" node <<'NODE'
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
let webProcesses = 0, networkProcesses = 0, failed = false;
for (const pid of tree) {
  if (pid === root) continue;
  let comm = "", cmd = "", env = "";
  try { comm = fs.readFileSync(`/proc/${pid}/comm`, "utf8").trim(); } catch (_) {}
  try { cmd = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8").replace(/\0/g, " "); } catch (_) {}
  try { env = fs.readFileSync(`/proc/${pid}/environ`, "utf8"); } catch (_) {}
  if (comm.startsWith("WebKitWebProces")) webProcesses++;
  if (comm.startsWith("WebKitNetworkPr")) networkProcesses++;
  if (cmd.includes(token) || env.includes(token)) {
    console.error(`FAIL: bridge token inherited by child pid=${pid} comm=${comm}`);
    failed = true;
  }
  if (env.includes("WEBKIT_DISABLE_DMABUF_RENDERER=1")) {
    console.error(`FAIL: WebKit child pid=${pid} has DMA-BUF renderer disabled`);
    failed = true;
  }
}
if (webProcesses < 1) { console.error("FAIL: no WebKitWebProcess child found"); failed = true; }
if (networkProcesses < 1) { console.error("FAIL: no WebKitNetworkProcess child found"); failed = true; }
console.log(`INFO: host descendants web_processes=${webProcesses} network_processes=${networkProcesses}`);
process.exit(failed ? 1 : 0);
NODE
  then
    pass "bridge token is absent from host children; WebKit engine processes found"
  else
    fail "host process-tree isolation check failed"
  fi
fi

echo "== optional session services =="
FCITX_PIDS="$(pgrep -u "$(id -u)" -x fcitx5 2>/dev/null | tr '\n' ' ' || true)"
if [ -n "${FCITX_PIDS// /}" ]; then
  info "fcitx5 running pid(s)=$FCITX_PIDS"
else
  if [ "${EXPECT_FCITX5:-0}" = "1" ]; then
    fail "fcitx5 not running (EXPECT_FCITX5=1)"
  else
    warn "fcitx5 not detected (set EXPECT_FCITX5=1 to make this a failure)"
  fi
fi
if pgrep -u "$(id -u)" -af 'misty-webdesk-session' >/dev/null 2>&1; then
  info "NixOS misty-webdesk session wrapper process detected"
else
  info "session wrapper not detected by name (manual/idiosyncratic launch is okay)"
fi
if command -v fcitx5-remote >/dev/null 2>&1 && [ "${EXPECT_FCITX5:-0}" = "1" ]; then
  info "fcitx5-remote: $(fcitx5-remote -n 2>/dev/null || echo unavailable)"
fi

echo "== manual interactive checklist (not automated) =="
cat <<'EOF'
  [ ] Panel Overview button opens the overlay; Esc/Close hides it.
  [ ] Search field accepts Japanese IME composition and Enter launches the app.
  [ ] Focus moves back to a normal terminal window after closing the overlay.
  [ ] Kill webdesk-host from a terminal; it restarts and panel/background return.
  [ ] Hotplug a second output; panel appears on both (no duplicate on same output).
  [ ] Set fractional scale; text/layer geometry stays aligned (no oversized surface).
  [ ] Start/verify Waybar or other external layer clients do not conflict.
EOF

echo "== result =="
if [ "$FAILS" -ne 0 ]; then
  echo "DEVICE VERIFY FAILED: $FAILS failure(s), $WARNS warning(s)" >&2
  exit 1
fi
echo "DEVICE VERIFY OK ($WARNS warning(s))"
