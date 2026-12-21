# webdesk-host (Phase 1 prototype)

Rust host for Misty WebDesk using WebKitGTK 6.0 + GTK4 + `gtk4-layer-shell`.

The host is a normal Wayland client process owned by the user:

- reads the Mantis bridge endpoint/token from the environment or
  `$XDG_RUNTIME_DIR/misty-bridge-token`
- loads the active Template's `ui/webdesk/webdesk.json` through Misty's `/ui/`
  static server (or `--manifest <path-or-url>`)
- creates one layer-shell `GtkApplicationWindow` + `WebKitWebView` per declared
  surface and matching output
- injects the `<host>/src/bootstrap.js` RPC bootstrap (no bridge token is exposed)
- keeps a normalized Mirror of Misty windows/outputs/template state via bridge
  snapshots + SSE `/events` + 1 Hz stats refresh
- forwards capability-checked high-level commands (`windows.*`, `workspace.*`,
  `apps.*`, `template.command`, `template.state`, `theme.*`, `surface.show/hide`)
  and replies asynchronously to page Promises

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

## Current limitations (Phase 1)

- The reference Template's layout policy is built from
  `src/template/layout.ts` via `npm run build:template`; the Web UI remains an
  ES-module prototype with browser mock + auto-reload dev server
  (`npm run dev`).
- Host supervision is provided by the NixOS module session wrapper; a systemd
  user service variant and real Ly boot verification remain for the device
  validation pass.
- The overlay surface currently lands below the top panel's exclusive zone
  (`y=40`); that is acceptable for the reference layout but should be reviewed
  when final surface geometry is specified.
- Real DRM output, WebKitGTK DMA-BUF rendering, fractional scale and real
  multi-output hotplug verification remain for the device validation pass.
