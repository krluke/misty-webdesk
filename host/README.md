# webdesk-host (Phase 6)

Rust host for Misty WebDesk using WebKitGTK 6.0 + GTK4 + `gtk4-layer-shell`.

The host is a normal Wayland client process owned by the user:

- reads the Misty bridge endpoint/token from the environment or
  `$XDG_RUNTIME_DIR/misty-bridge-token`, then removes `MISTY_BRIDGE_TOKEN` from
  its environment before WebKit helper processes can inherit it
- loads the active Template's `ui/webdesk/webdesk.json` through Misty's `/ui/`
  static server (or `--manifest <path-or-url>`)
- creates one layer-shell `GtkApplicationWindow` per declared surface; WebKit
  surfaces host a `WebKitWebView`, while `"engine": "native"` background
  surfaces draw directly with GTK/Cairo (no WebKit content process)
- can keep a hidden WebView warm for a bounded `hiddenCacheMs` grace period
  (unmapping the window) so rapid show/hide cycles reuse the WebKit process and matching output
- injects the `<host>/src/bootstrap.js` RPC bootstrap (no bridge token is
  exposed) and applies a production CSP through WebKitGTK's header-like
  `default-content-security-policy` property
- uses a dedicated `WebKitNetworkSession` under
  `$XDG_STATE_HOME/misty-webdesk/webkit-data` and
  `$XDG_CACHE_HOME/misty-webdesk/webkit-cache` (ephemeral fallback on failure)
- keeps a normalized Mirror of Misty windows/outputs/template state via bridge
  snapshots + SSE `/events` + 1 Hz stats refresh
- exposes host diagnostics (`host.info` / `host.diagnostics`): uptime, live
  surfaces (with `hidden` state), and WebKit content-process termination counters
  (crash/kill) so a restarted surface is observable
- forwards fine-grained `windows.opened` / `windows.closed` / `windows.updated`
  / `windows.focused` / `windows.transitionDone` events to initialized, visible surfaces
  (bounded queue, no replay)
- forwards lightweight `template.state` events (with `hostTimeMs`) without refetching,
  including to hidden-cached views so they can observe state and self-show
- supports `surface.setKeyboard` / `surface.setInput` runtime controls, and manifest
  `"transparent": true` / `"input": "none"` for foreground WebKit chrome over windows
- forwards capability-checked high-level commands (`windows.focus/close/
  moveToWorkspace/setFlags/move/resize`, `workspace.*`, `apps.*`,
  `template.command`, `template.state`, `theme.*`, `surface.show/hide`,
  `providers.*`, `host.diagnostics`) and replies asynchronously to page Promises;
  window commands validate parameters and window existence before forwarding to
  Misty `/api/window/flags`
- window operations: `windows.setFlags` (floating rect or clear, minimized,
  alwaysOnTop, workspace), `windows.move` / `windows.resize` (explicit floating
  geometry using the window's current size/position), alongside existing focus /
  close / workspace move; all are validated and rate-limited per surface
- collects optional manifest `providers` (`file` or shell-free `command`, text or
  JSON, bounded interval/timeout/64 KiB output) on host threads and exposes
  read-only results only to surfaces with the `providers` capability
- enforces a host method allowlist, the 64 KiB page-message cap, and a per-surface
  30-token / 30-per-second rate limit
- blocks external navigation (URL-parsed same-origin/path check including
  percent-encoded traversal), new windows, permission prompts, script dialogs,
  file/color choosers, printing, notifications, and downloads; settings disable
  file/data URL access, encrypted media, media streams, clipboard JS access, and
  automatic windows; developer extras remain disabled unless console debug
  logging is enabled

## Build and run

```sh
# Build (inside the provided Nix shell)
nix-shell host/shell.nix --run 'cargo build --manifest-path host/Cargo.toml'

# Run against the current Misty session
export XDG_RUNTIME_DIR=/run/user/$(id -u)
export WAYLAND_DISPLAY=wayland-misty-0   # or the session socket name
export MISTY_BRIDGE_PORT=3939            # if non-default
export MISTY_BRIDGE_TOKEN="$(cat "$XDG_RUNTIME_DIR/misty-bridge-token")"
./host/target/debug/webdesk-host
```

Useful options:

- `--manifest PATH_OR_URL`: use a specific `webdesk.json` instead of the active
  Template's `/ui/webdesk/webdesk.json`
- `--ui-base URL`: override the static Web UI base (default derives from the
  manifest URL or `http://127.0.0.1:$MISTY_BRIDGE_PORT/ui/webdesk/`)
- `--check-manifest PATH_OR_URL`: validate a manifest without starting GTK
- `--version`
- `WEBDESK_DEBUG=1`: enable WebKit console messages on stdout

The host waits briefly for `$XDG_RUNTIME_DIR/misty-bridge-token` when started
from a session wrapper. Monitor `items-changed` events reconcile per-output
layer surfaces as outputs are added or removed.

Nix users can build/install through the repository flake:

```sh
nix build .#misty-webdesk
```

and enable supervised Ly/greetd sessions with `programs.mistyWebdesk` (see
`nix/module.nix`). The wrapper starts the Misty compositor, waits for the
bridge to answer, launches the host, restarts it if it exits, and tears both
down when the session ends.

Nested-Wayland test note: under a nested **winit** Misty session the parent EGL
stack lacks `EGL_WL_bind_wayland_display`; for the Phase 1 nested smoke test the
host was started with `WEBKIT_DISABLE_DMABUF_RENDERER=1`. Do not disable the
DMA-BUF renderer in production; verify the default path on the real DRM backend.

## Verification scripts

From the repository root:

```sh
# Unit/SDK/manifest checks (host cargo tests run inside host/shell.nix)
scripts/check.sh

# Full nested-session smoke + security + crash/reconnect E2E
# (run inside Misty's devShell; uses elevated nested winit Misty)
scripts/e2e-host.sh

# Performance measurement: idle reference UI + full-screen animation fixture
scripts/perf-host.sh

# Read-only checker for a live real DRM session (never prints the token)
scripts/device-verify-webdesk.sh
```

See `docs/phase3-report.md` through `docs/phase6-report.md`,
`docs/security-checklist.md`, and `docs/device-verification.md` for measured
results, provider behavior, peripheral denials, and the remaining device
checklist.

## Current limitations

- Host supervision is provided by the NixOS module session wrapper; a systemd
  user service variant and real Ly boot verification remain for the device
  validation pass.
- The overlay surface currently lands below the top panel's exclusive zone
  (`y=40`); that is acceptable for the reference layout but should be reviewed
  when final surface geometry is specified.
- Real DRM output, WebKitGTK DMA-BUF rendering, fractional scale and real
  multi-output hotplug verification remain for the device validation pass.
