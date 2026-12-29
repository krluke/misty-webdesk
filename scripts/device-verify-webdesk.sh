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
#   WAIT_OUTPUTS=2              wait until N outputs are connected (hotplug test)
#   WAIT_TIMEOUT=120            max seconds to wait for WAIT_OUTPUTS
#   EXPECT_SCALE=1.0            fail unless any output reports this scale
#   EXPECT_LOCK=1               require session_locked state (1/0)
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

for cmd in curl python3; do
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
if printf '%s' "$version" | python3 -c '
import json, sys
j = json.load(sys.stdin)
print("INFO: misty api=%s apiVersion=%s compositor=%s" % (j.get("api"), j.get("apiVersion"), j.get("compositor")))
sys.exit(0 if j.get("api") == "1" else 1)
'; then
  pass "Misty bridge API reachable (token not printed)"
else
  fail "unexpected Misty API major"
fi

templates="$(api /api/templates || true)"
active="$(printf '%s' "$templates" | python3 -c '
import json, sys
try:
    print(json.load(sys.stdin).get("active") or "", end="")
except Exception:
    pass
' 2>/dev/null || true)"
if [ "$active" = "$EXPECTED_TEMPLATE" ]; then
  pass "active template is $active"
else
  fail "active template is '$active' (expected $EXPECTED_TEMPLATE)"
fi

template_state="$(api /api/template/state || true)"
if printf '%s' "$template_state" | python3 -c '
import json, sys
try:
    j = json.load(sys.stdin)
    layout = (j.get("state") or {}).get("layout")
    sys.exit(0 if isinstance(layout, dict) and isinstance(layout.get("mode"), str) else 1)
except Exception:
    sys.exit(1)
'; then
  pass "Template publishes layout state"
else
  fail "Template state missing layout.mode: $template_state"
fi

if TEMPLATE_STATE_JSON="$template_state" python3 <<'PY'
import json, os, sys

try:
    j = json.loads(os.environ.get("TEMPLATE_STATE_JSON", ""))
except Exception as exc:
    print(f"FAIL: invalid template state JSON: {exc}", file=sys.stderr)
    sys.exit(1)
state = j.get("state") or {}
failed = False
if not isinstance(state.get("workspace"), int):
    print("FAIL: Template state missing integer workspace index", file=sys.stderr)
    failed = True
layouts = state.get("workspaceLayouts")
if not isinstance(layouts, dict):
    print("FAIL: Template state missing workspaceLayouts object", file=sys.stderr)
    failed = True
else:
    for key, value in layouts.items():
        if not (isinstance(key, str) and key.isdigit()):
            print(f"FAIL: invalid workspaceLayouts key: {key!r}", file=sys.stderr)
            failed = True
        if not isinstance(value, dict) or not isinstance(value.get("mode"), str):
            print(f"FAIL: invalid workspaceLayouts entry for {key}: {value!r}", file=sys.stderr)
            failed = True
print(
    "INFO: template workspace="
    f"{state.get('workspace')} workspaceLayouts={len(layouts) if isinstance(layouts, dict) else 'missing'}"
)
sys.exit(1 if failed else 0)
PY
then
  pass "Template publishes workspace layout policy state"
else
  fail "Template state missing workspace/workspaceLayouts (old template build?)"
fi

if [ "$EXPECTED_TEMPLATE" = "webdesk" ] && [ "${EXPECT_MANIFEST_FEATURES:-1}" = "1" ]; then
  if TEMPLATES_JSON="$templates" python3 <<'PY'
import json, os, sys

try:
    data = json.loads(os.environ.get("TEMPLATES_JSON", ""))
    item = next(i for i in data.get("items", []) if i.get("name") == "webdesk")
    manifest_path = os.path.join(item["dir"], "ui", "webdesk", "webdesk.json")
    with open(manifest_path, encoding="utf-8") as fh:
        manifest = json.load(fh)
except Exception as exc:
    print(f"FAIL: cannot inspect active webdesk manifest: {exc}", file=sys.stderr)
    sys.exit(1)
failed = False
surfaces = {s.get("id"): s for s in manifest.get("surfaces", []) if isinstance(s, dict)}
bg = surfaces.get("background") or {}
if bg.get("engine") != "native":
    print(f"FAIL: background engine is {bg.get('engine')!r}, expected 'native'", file=sys.stderr)
    failed = True
overlay = surfaces.get("overlay") or {}
hidden = overlay.get("hiddenCacheMs", 0)
if not isinstance(hidden, int) or hidden <= 0:
    print(f"FAIL: overlay hiddenCacheMs is {hidden!r}, expected > 0", file=sys.stderr)
    failed = True
print(
    f"INFO: manifest background.engine={bg.get('engine')} overlay.hiddenCacheMs={hidden}"
)
sys.exit(1 if failed else 0)
PY
  then
    pass "active webdesk manifest uses native background and overlay hidden cache"
  else
    fail "active webdesk manifest is missing native background / hiddenCacheMs"
  fi
fi

core_state="$(api /api/state || true)"
if TEMPLATE_STATE_JSON="$template_state" CORE_STATE_JSON="$core_state" python3 <<'PY'
import json, os, sys

try:
    template = json.loads(os.environ.get("TEMPLATE_STATE_JSON", ""))
    core = json.loads(os.environ.get("CORE_STATE_JSON", ""))
except Exception as exc:
    print(f"FAIL: invalid state JSON: {exc}", file=sys.stderr)
    sys.exit(1)
tw = (template.get("state") or {}).get("workspace")
cw = core.get("workspace")
if isinstance(tw, int) and isinstance(cw, int) and tw == cw:
    sys.exit(0)
if isinstance(tw, int) and cw is None:
    sys.exit(0)
print(f"FAIL: template workspace={tw!r} does not match core /api/state.workspace={cw!r}", file=sys.stderr)
sys.exit(1)
PY
then
  pass "Template workspace matches Core active workspace"
else
  fail "Template workspace and Core active workspace differ"
fi

echo "== outputs and layer surfaces =="
outputs="$(api /api/outputs || true)"
WAIT_OUTPUTS="${WAIT_OUTPUTS:-0}"
WAIT_TIMEOUT="${WAIT_TIMEOUT:-0}"
if [ "$WAIT_OUTPUTS" -gt 0 ]; then
  echo "INFO: waiting for $WAIT_OUTPUTS output(s) (timeout ${WAIT_TIMEOUT}s)"
  deadline=$(( $(date +%s) + WAIT_TIMEOUT ))
  while :; do
    count="$(printf '%s' "$outputs" | python3 -c 'import json,sys; print(len(json.load(sys.stdin)))' 2>/dev/null || echo 0)"
    [ "$count" -ge "$WAIT_OUTPUTS" ] && break
    if [ "$WAIT_TIMEOUT" -gt 0 ] && [ "$(date +%s)" -ge "$deadline" ]; then
      echo "WARN: timed out waiting for $WAIT_OUTPUTS output(s) (have $count)" >&2
      break
    fi
    sleep 1
    outputs="$(api /api/outputs || true)"
  done
fi
if OUTPUTS_JSON="$outputs" python3 <<'PY'
import json, os, sys

expected = int(os.environ["EXPECT_OUTPUTS"]) if os.environ.get("EXPECT_OUTPUTS") else 0
expect_scale = os.environ.get("EXPECT_SCALE", "")
try:
    data = json.loads(os.environ.get("OUTPUTS_JSON", ""))
except Exception as exc:
    print(f"FAIL: invalid /api/outputs JSON: {exc}", file=sys.stderr)
    sys.exit(1)
if not isinstance(data, list) or not data:
    print("FAIL: no outputs reported", file=sys.stderr)
    sys.exit(1)
failed = False
if expected and len(data) < expected:
    print(f"FAIL: only {len(data)} output(s), expected >= {expected}", file=sys.stderr)
    failed = True
if expect_scale and not any(str(o.get("scale", "")).startswith(expect_scale) for o in data):
    print(f"FAIL: no output with scale {expect_scale}", file=sys.stderr)
    failed = True
for out in data:
    print(
        f"INFO: output {out.get('name')} {out.get('w')}x{out.get('h')} "
        f"scale={out.get('scale')} usableY={out.get('usableY')} "
        f"usableH={out.get('usableH')} active={out.get('active')}"
    )
    if not (float(out.get("usableY") or 0) > 0):
        print(f"FAIL: output {out.get('name')} usableY not reserved by panel: {out.get('usableY')}", file=sys.stderr)
        failed = True
sys.exit(1 if failed else 0)
PY
then
  pass "outputs report panel usable area"
else
  fail "output/scale check failed"
fi

layers="$(api /api/layers || true)"
if LAYERS_JSON="$layers" python3 <<'PY'
import json, os, sys

try:
    data = json.loads(os.environ.get("LAYERS_JSON", ""))
except Exception as exc:
    print(f"FAIL: invalid /api/layers JSON: {exc}", file=sys.stderr)
    sys.exit(1)
if not isinstance(data, list):
    print("FAIL: /api/layers is not a list", file=sys.stderr)
    sys.exit(1)
bg = [x for x in data if x.get("namespace") == "webdesk-background"]
panel = [x for x in data if x.get("namespace") == "webdesk-panel"]
overlay = [x for x in data if x.get("namespace") == "webdesk-overlay"]
print(f"INFO: layers background={len(bg)} panel={len(panel)} overlay={len(overlay)}")
failed = False
if len(bg) < 1:
    print("FAIL: webdesk-background surface missing", file=sys.stderr)
    failed = True
if len(panel) < 1:
    print("FAIL: webdesk-panel surface missing", file=sys.stderr)
    failed = True
for p in panel:
    if p.get("layer") != "top":
        print(f"FAIL: panel layer is {p.get('layer')}", file=sys.stderr)
        failed = True
    if int(p.get("exclusive_zone", 0)) != 40:
        print(f"FAIL: panel exclusive_zone is {p.get('exclusive_zone')} (expected 40)", file=sys.stderr)
        failed = True
    if int(p.get("h", 0)) != 40:
        print(f"FAIL: panel height is {p.get('h')} (expected 40)", file=sys.stderr)
        failed = True
sys.exit(1 if failed else 0)
PY
then
  pass "reference background + top panel surfaces present"
else
  fail "layer surface check failed"
fi

echo "== host process tree / token and DMA-BUF isolation =="
HOST_PID="$(pgrep -u "$(id -u)" -f '/webdesk-host([[:space:]]|$)' 2>/dev/null | head -1 || true)"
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
  if HOST_ROOT="$HOST_PID" BRIDGE_TOKEN="$TOKEN" python3 <<'PY'
import os, sys

root = int(os.environ["HOST_ROOT"])
token = os.environ["BRIDGE_TOKEN"].encode()
procs = {}
for name in os.listdir("/proc"):
    if not name.isdigit():
        continue
    try:
        stat = open(f"/proc/{name}/stat", "r", encoding="utf-8", errors="replace").read()
        rest = stat[stat.rfind(")") + 2:].split()
        procs[int(name)] = int(rest[1])
    except Exception:
        pass
tree = {root}
changed = True
while changed:
    changed = False
    for pid, ppid in procs.items():
        if pid not in tree and ppid in tree:
            tree.add(pid)
            changed = True
web_processes = 0
network_processes = 0
failed = False
for pid in tree:
    if pid == root:
        continue
    comm = ""
    cmd = b""
    env = b""
    try:
        comm = open(f"/proc/{pid}/comm", "r", encoding="utf-8", errors="replace").read().strip()
    except Exception:
        pass
    try:
        cmd = open(f"/proc/{pid}/cmdline", "rb").read().replace(b"\0", b" ")
    except Exception:
        pass
    try:
        env = open(f"/proc/{pid}/environ", "rb").read()
    except Exception:
        pass
    if comm.startswith("WebKitWebProces"):
        web_processes += 1
    if comm.startswith("WebKitNetworkPr"):
        network_processes += 1
    if token in cmd or token in env:
        print(f"FAIL: bridge token inherited by child pid={pid} comm={comm}", file=sys.stderr)
        failed = True
    if b"WEBKIT_DISABLE_DMABUF_RENDERER=1" in env:
        print(f"FAIL: WebKit child pid={pid} has DMA-BUF renderer disabled", file=sys.stderr)
        failed = True
if web_processes < 1:
    print("FAIL: no WebKitWebProcess child found", file=sys.stderr)
    failed = True
if network_processes < 1:
    print("FAIL: no WebKitNetworkProcess child found", file=sys.stderr)
    failed = True
print(f"INFO: host descendants web_processes={web_processes} network_processes={network_processes}")
sys.exit(1 if failed else 0)
PY
  then
    pass "bridge token is absent from host children; WebKit engine processes found"
  else
    fail "host process-tree isolation check failed"
  fi
fi

echo "== optional session services =="
EXPECT_LOCK="${EXPECT_LOCK:-}"
if [ -n "$EXPECT_LOCK" ]; then
  frame="$(api /api/stats/frame || true)"
  locked="$(printf '%s' "$frame" | python3 -c 'import json,sys; print("1" if json.load(sys.stdin).get("session_locked") else "0")' 2>/dev/null || echo 0)"
  owner="$(printf '%s' "$frame" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("session_lock_owner") or "none")' 2>/dev/null || echo none)"
  if [ "$locked" = "$EXPECT_LOCK" ]; then
    pass "session lock state matches expectation (locked=$locked owner=$owner)"
  else
    fail "session_locked=$locked (expected $EXPECT_LOCK, owner=$owner)"
  fi
fi
# The NixOS fcitx5-with-addons wrapper process has comm `.fcitx5-wrapped`
# while the inner process is the allowlisted fcitx5 ELF; accept either.
FCITX_PIDS="$(ps -u "$(id -u)" -o pid=,comm= 2>/dev/null | awk '$2 == "fcitx5" || $2 == ".fcitx5-wrapped" { print $1 }' | tr '\n' ' ' || true)"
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
  [ ] Re-open the overlay quickly: it should reuse the warm WebView (no flash/reload).
  [ ] Search field accepts Japanese IME composition and Enter launches the app.
  [ ] Focus moves back to a normal terminal window after closing the overlay.
  [ ] Panel background is the native renderer (no extra WebKit background process).
  [ ] Change layout mode/gap on workspace 0, switch to 1, switch back: layout restores.
  [ ] Drag a window row in Overview onto a workspace tile: window moves workspace.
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
