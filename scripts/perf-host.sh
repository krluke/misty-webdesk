#!/usr/bin/env bash
# Measure webdesk-host startup, host process-tree RSS/CPU, and Misty frame
# statistics in an isolated nested winit session.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

MISTY_BIN="${MISTY_BIN:-$ROOT/../Compositor/target/debug/misty-compositor}"
HOST_BIN="${WEBDESK_HOST_BIN:-$ROOT/host/target/debug/webdesk-host}"
PARENT_WAYLAND="${WAYLAND_DISPLAY:-}"
RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
# Avoid ports WebKit treats as restricted (for example 4045, 4190).
PORT="${PERF_BRIDGE_PORT:-$((4800 + (RANDOM % 100)))}"
SOCKET="wayland-misty-webdesk-perf-$$"
TOKEN="webdesk-perf-$$-${RANDOM}"
BASE="http://127.0.0.1:$PORT"
DURATION="${PERF_DURATION:-5}"
ANIM_PORT=$((PORT + 11))
ANIM_BASE="http://127.0.0.1:$ANIM_PORT"
TMP="$(mktemp -d "${TMPDIR:-/tmp/opencode}/misty-webdesk-perf.XXXXXX")"
MISTY_PID=""
HOST_PID=""
ANIM_SERVER_PID=""

for bin in "$MISTY_BIN" "$HOST_BIN"; do
  [ -x "$bin" ] || { echo "missing executable: $bin" >&2; exit 2; }
done
[ -n "$PARENT_WAYLAND" ] || { echo "WAYLAND_DISPLAY is required" >&2; exit 2; }

api() { curl -fsS --max-time 3 -H "X-Misty-Token: $TOKEN" "$BASE$1"; }
cleanup() {
  trap - EXIT INT TERM
  [ -n "$HOST_PID" ] && kill "$HOST_PID" 2>/dev/null || true
  [ -n "$ANIM_SERVER_PID" ] && kill "$ANIM_SERVER_PID" 2>/dev/null || true
  [ -n "$MISTY_PID" ] && kill "$MISTY_PID" 2>/dev/null || true
  wait 2>/dev/null || true
  rm -f "$RUNTIME_DIR/$SOCKET" "$RUNTIME_DIR/$SOCKET.lock"
  if [ "${PERF_KEEP:-0}" = "1" ]; then
    echo "logs kept in $TMP"
  else
    rm -rf "$TMP"
  fi
}
trap cleanup EXIT INT TERM

# Recursively measure a process tree from /proc.
tree_stats() {
  node -e '
    const fs = require("fs");
    const root = Number(process.argv[1]);
    const all = new Map();
    for (const name of fs.readdirSync("/proc")) {
      if (!/^[0-9]+$/.test(name)) continue;
      try {
        const stat = fs.readFileSync(`/proc/${name}/stat`, "utf8");
        const end = stat.lastIndexOf(")");
        const rest = stat.slice(end + 2).trim().split(/\s+/);
        const pid = Number(name);
        let pssKb = Number(rest[21]) * 4;
        try {
          const rollup = fs.readFileSync(`/proc/${name}/smaps_rollup`, "utf8");
          const m = rollup.match(/^Pss:\s+(\d+) kB/m);
          if (m) pssKb = Number(m[1]);
        } catch (_) {}
        all.set(pid, {
          ppid: Number(rest[1]),
          utime: Number(rest[11]),
          stime: Number(rest[12]),
          rssKb: Number(rest[21]) * 4,
          pssKb,
        });
      } catch (_) {}
    }
    const tree = new Set([root]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const [pid, p] of all) {
        if (!tree.has(pid) && tree.has(p.ppid)) { tree.add(pid); changed = true; }
      }
    }
    let utime = 0, stime = 0, rssKb = 0, pssKb = 0, procs = 0;
    for (const pid of tree) {
      const p = all.get(pid);
      if (!p) continue;
      utime += p.utime;
      stime += p.stime;
      rssKb += p.rssKb;
      pssKb += p.pssKb;
      procs++;
    }
    const hz = Number(process.argv[2]);
    console.log(JSON.stringify({ procs, rss_kb: rssKb, pss_kb: pssKb, cpu_ticks: utime + stime, hz }));
  ' "$1" "$(getconf CLK_TCK 2>/dev/null || echo 100)"
}

XDG_RUNTIME_DIR="$RUNTIME_DIR" WAYLAND_DISPLAY="$PARENT_WAYLAND" \
MISTY_BACKEND=winit MISTY_SOCKET="$SOCKET" MISTY_BRIDGE_PORT="$PORT" \
MISTY_BRIDGE_TOKEN="$TOKEN" MISTY_TEMPLATE_DIR="$ROOT/templates" \
MISTY_NO_FULLSCREEN=1 MISTY_CONFIG_WATCH=0 MISTY_NO_XWAYLAND=1 \
XDG_STATE_HOME="$TMP/state" \
"$MISTY_BIN" --template webdesk >"$TMP/misty.log" 2>&1 &
MISTY_PID=$!
for _ in $(seq 1 100); do
  if curl -fsS --max-time 1 -H "X-Misty-Token: $TOKEN" "$BASE/api/version" >/dev/null 2>&1; then break; fi
  kill -0 "$MISTY_PID" 2>/dev/null || { echo "Misty exited early" >&2; exit 1; }
  sleep 0.1
done

START_MS="$(date +%s%3N)"
env -u GTK_IM_MODULE -u QT_IM_MODULE -u XMODIFIERS \
  -u LD_LIBRARY_PATH -u __EGL_VENDOR_LIBRARY_DIRS -u LIBGL_DRIVERS_PATH \
  XDG_RUNTIME_DIR="$RUNTIME_DIR" WAYLAND_DISPLAY="$SOCKET" \
  XDG_STATE_HOME="$TMP/host-state" XDG_CACHE_HOME="$TMP/host-cache" \
  MISTY_BRIDGE_PORT="$PORT" MISTY_BRIDGE_TOKEN="$TOKEN" \
  WEBKIT_DISABLE_DMABUF_RENDERER=1 \
  "$HOST_BIN" >"$TMP/host.log" 2>&1 &
HOST_PID=$!

for _ in $(seq 1 200); do
  kill -0 "$HOST_PID" 2>/dev/null || { echo "host exited early" >&2; tail -20 "$TMP/host.log" >&2; exit 1; }
  layers="$(api /api/layers 2>/dev/null || true)"
  if printf '%s' "$layers" | grep -q 'webdesk-panel'; then break; fi
  sleep 0.05
done
STARTUP_MS=$(( $(date +%s%3N) - START_MS ))
printf '%s' "$layers" | grep -q 'webdesk-panel' || { echo "panel did not appear" >&2; exit 1; }

sleep 2
before_tree="$(tree_stats "$HOST_PID")"
before_frames="$(api /api/stats/frame)"
sleep "$DURATION"
after_tree="$(tree_stats "$HOST_PID")"
after_frames="$(api /api/stats/frame)"

node - "$STARTUP_MS" "$DURATION" "$before_tree" "$after_tree" "$before_frames" "$after_frames" <<'NODE'
const [startup, duration, bt, at, bf, af] = process.argv.slice(2);
const b = JSON.parse(bt), a = JSON.parse(at), bframe = JSON.parse(bf), aframe = JSON.parse(af);
const secs = Number(duration);
const cpuMs = ((a.cpu_ticks - b.cpu_ticks) / a.hz) * 1000;
const cpuPct = (cpuMs / (secs * 1000)) * 100;
const frames = (aframe.frames_total || 0) - (bframe.frames_total || 0);
const skipped = (aframe.frames_skipped || 0) - (bframe.frames_skipped || 0);
console.log(`HOST_STARTUP_MS=${startup}`);
console.log(`HOST_TREE_PROCS=${a.procs}`);
console.log(`HOST_TREE_RSS_KB=${a.rss_kb}`);
console.log(`HOST_TREE_PSS_KB=${a.pss_kb}`);
console.log(`HOST_TREE_CPU_PCT=${cpuPct.toFixed(2)}`);
console.log(`MISTY_FRAMES_DELTA=${frames}`);
console.log(`MISTY_FRAMES_SKIPPED_DELTA=${skipped}`);
console.log(`MISTY_LAST_FRAME_MS=${aframe.last_frame_ms ?? "null"}`);
console.log(`MISTY_OVERLAY_MS=${aframe.overlay_ms ?? "null"}`);
console.log(`MISTY_FPS=${aframe.fps ?? "null"}`);
const maxCpu = process.env.PERF_MAX_IDLE_CPU_PCT;
const maxPssMb = process.env.PERF_MAX_IDLE_PSS_MB;
let failed = false;
if (maxCpu && cpuPct > Number(maxCpu)) {
  console.error(`FAIL: idle CPU ${cpuPct.toFixed(2)}% > PERF_MAX_IDLE_CPU_PCT=${maxCpu}`);
  failed = true;
}
if (maxPssMb && a.pss_kb > Number(maxPssMb) * 1024) {
  console.error(`FAIL: idle PSS ${Math.round(a.pss_kb / 1024)} MB > PERF_MAX_IDLE_PSS_MB=${maxPssMb}`);
  failed = true;
}
if (failed) process.exit(1);
NODE

# Full-screen CSS animation fixture: reuse the same nested Misty session and
# measure the host tree + compositor frame impact with one animated surface.
echo "== fullscreen CSS animation scenario =="
kill "$HOST_PID" 2>/dev/null || true
wait "$HOST_PID" 2>/dev/null || true
HOST_PID=""
for _ in $(seq 1 50); do
  layers="$(api /api/layers 2>/dev/null || true)"
  if ! printf '%s' "$layers" | grep -q 'webdesk-panel'; then break; fi
  sleep 0.1
done

node "$ROOT/tests/e2e/security-server.mjs" --port "$ANIM_PORT" \
  --report "$TMP/anim-report.jsonl" --requests "$TMP/anim-requests.log" \
  >"$TMP/anim-server.log" 2>&1 &
ANIM_SERVER_PID=$!
for _ in $(seq 1 50); do
  curl -fsS --max-time 1 "$ANIM_BASE/animation.html" >/dev/null 2>&1 && break
  sleep 0.1
done

ANIM_START_MS="$(date +%s%3N)"
env -u GTK_IM_MODULE -u QT_IM_MODULE -u XMODIFIERS \
  -u LD_LIBRARY_PATH -u __EGL_VENDOR_LIBRARY_DIRS -u LIBGL_DRIVERS_PATH \
  XDG_RUNTIME_DIR="$RUNTIME_DIR" WAYLAND_DISPLAY="$SOCKET" \
  XDG_STATE_HOME="$TMP/host-state" XDG_CACHE_HOME="$TMP/host-cache" \
  MISTY_BRIDGE_PORT="$PORT" MISTY_BRIDGE_TOKEN="$TOKEN" \
  WEBKIT_DISABLE_DMABUF_RENDERER=1 \
  "$HOST_BIN" \
  --manifest "$ROOT/tests/e2e/security/animation-manifest.json" \
  --ui-base "$ANIM_BASE/" >"$TMP/anim-host.log" 2>&1 &
HOST_PID=$!
anim_ready=0
for _ in $(seq 1 200); do
  kill -0 "$HOST_PID" 2>/dev/null || { echo "animation host exited early" >&2; tail -20 "$TMP/anim-host.log" >&2; exit 1; }
  layers="$(api /api/layers 2>/dev/null || true)"
  if printf '%s' "$layers" | grep -q 'webdesk-anim'; then anim_ready=1; break; fi
  sleep 0.05
done
[ "$anim_ready" = 1 ] || { echo "animation surface did not appear" >&2; exit 1; }
ANIM_STARTUP_MS=$(( $(date +%s%3N) - ANIM_START_MS ))

sleep 2
anim_before_tree="$(tree_stats "$HOST_PID")"
anim_before_frames="$(api /api/stats/frame)"
sleep "$DURATION"
anim_after_tree="$(tree_stats "$HOST_PID")"
anim_after_frames="$(api /api/stats/frame)"
kill "$HOST_PID" 2>/dev/null || true
wait "$HOST_PID" 2>/dev/null || true
HOST_PID=""
kill "$ANIM_SERVER_PID" 2>/dev/null || true
wait "$ANIM_SERVER_PID" 2>/dev/null || true
ANIM_SERVER_PID=""

node - "$ANIM_STARTUP_MS" "$DURATION" "$anim_before_tree" "$anim_after_tree" "$anim_before_frames" "$anim_after_frames" <<'NODE'
const [startup, duration, bt, at, bf, af] = process.argv.slice(2);
const b = JSON.parse(bt), a = JSON.parse(at), bframe = JSON.parse(bf), aframe = JSON.parse(af);
const secs = Number(duration);
const cpuMs = ((a.cpu_ticks - b.cpu_ticks) / a.hz) * 1000;
const cpuPct = (cpuMs / (secs * 1000)) * 100;
const frames = (aframe.frames_total || 0) - (bframe.frames_total || 0);
const skipped = (aframe.frames_skipped || 0) - (bframe.frames_skipped || 0);
console.log(`ANIMATION_HOST_STARTUP_MS=${startup}`);
console.log(`ANIMATION_HOST_TREE_RSS_KB=${a.rss_kb}`);
console.log(`ANIMATION_HOST_TREE_PSS_KB=${a.pss_kb}`);
console.log(`ANIMATION_HOST_TREE_CPU_PCT=${cpuPct.toFixed(2)}`);
console.log(`ANIMATION_MISTY_FRAMES_DELTA=${frames}`);
console.log(`ANIMATION_MISTY_FRAMES_SKIPPED_DELTA=${skipped}`);
console.log(`ANIMATION_MISTY_LAST_FRAME_MS=${aframe.last_frame_ms ?? "null"}`);
console.log(`ANIMATION_MISTY_FPS=${aframe.fps ?? "null"}`);
const maxCpu = process.env.PERF_MAX_ANIM_CPU_PCT;
const maxPssMb = process.env.PERF_MAX_ANIM_PSS_MB;
let failed = false;
if (maxCpu && cpuPct > Number(maxCpu)) {
  console.error(`FAIL: animation CPU ${cpuPct.toFixed(2)}% > PERF_MAX_ANIM_CPU_PCT=${maxCpu}`);
  failed = true;
}
if (maxPssMb && a.pss_kb > Number(maxPssMb) * 1024) {
  console.error(`FAIL: animation PSS ${Math.round(a.pss_kb / 1024)} MB > PERF_MAX_ANIM_PSS_MB=${maxPssMb}`);
  failed = true;
}
if (failed) process.exit(1);
NODE
