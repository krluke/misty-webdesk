# WebKitGTK Layer-Shell Spike

Minimal validation harness for the Phase 0 engine decision. It creates one
`wlr-layer-shell` surface containing one `WebKitWebView`, loads an HTML fixture,
and prints page `window.webkit.messageHandlers.webdesk.postMessage(...)` messages
to stdout.

See [`docs/spike-report.md`](../../docs/spike-report.md) for measured results and
the engine decision.

## Build

```sh
nix-shell shell.nix --run 'make -C spike/webkitgtk'
```

or from this directory:

```sh
nix-shell --run 'make'
```

The build uses `gtk4`, `webkitgtk-6.0`, and `gtk4-layer-shell-0` from nixpkgs.
The local `webdesk-spike` binary is a build artifact and is ignored by git.

## Run against a nested Misty

In a terminal, start an isolated Misty winit session (adjust `WAYLAND_DISPLAY`
and the parent display for your host):

```sh
MISTY_TEMPLATE_DIR=/path/to/a/template-dir \
MISTY_BACKEND=winit \
MISTY_SOCKET=wayland-misty-wdspike \
MISTY_BRIDGE_PORT=3945 \
MISTY_BRIDGE_TOKEN=webdesk-spike-token \
MISTY_NO_FULLSCREEN=1 \
./target/debug/misty-compositor --template spike
```

Then in another terminal, from `misty-webdesk/`:

```sh
nix-shell spike/webkitgtk/shell.nix --run \
  'env XDG_RUNTIME_DIR=/run/user/$(id -u) \
       WAYLAND_DISPLAY=wayland-misty-wdspike \
       WEBKIT_DISABLE_DMABUF_RENDERER=1 \
       ./spike/webkitgtk/webdesk-spike \
         --url file:///absolute/path/to/spike/webkitgtk/fixture.html \
         --layer top --anchor left,right,top \
         --height 72 --exclusive-zone 72 \
         --keyboard exclusive'
```

Observe the surface with the bridge:

```sh
TOKEN=webdesk-spike-token
curl -sS -H "X-Misty-Token: $TOKEN" http://127.0.0.1:3945/api/layers
curl -sS -H "X-Misty-Token: $TOKEN" http://127.0.0.1:3945/api/outputs
curl -sS -H "X-Misty-Token: $TOKEN" http://127.0.0.1:3945/api/errors
```

To test click focus, restart the spike with `--keyboard on_demand` and send a
forwarded pointer click followed by a synthetic key through `/api/input`:

```sh
curl -sS -H "X-Misty-Token: $TOKEN" -H 'Content-Type: application/json' \
  -d '{"type":"pointer-button","button":272,"pressed":true,"forward":true,"x":300,"y":36}' \
  http://127.0.0.1:3945/api/input
curl -sS -H "X-Misty-Token: $TOKEN" -H 'Content-Type: application/json' \
  -d '{"type":"key","code":31,"pressed":true,"forward":true}' \
  http://127.0.0.1:3945/api/input
curl -sS -H "X-Misty-Token: $TOKEN" -H 'Content-Type: application/json' \
  -d '{"type":"key","code":31,"pressed":false,"forward":true}' \
  http://127.0.0.1:3945/api/input
```

## IME smoke setup used in the spike

The validated sequence used:

- `MISTY_IME_CLIENTS` set to the real fcitx5 ELF (resolve the Nix wrapper with
  `readlink -f <wrapper-dir>/.fcitx5-wrapped`).
- An isolated `XDG_CONFIG_HOME` containing a `fcitx5/profile` with `DefaultIM=mozc`.
- A private `dbus-daemon --session --address=unix:path=<bus-path> --fork` and
  `DBUS_SESSION_BUS_ADDRESS` pointing at it.
- fcitx5 started with `WAYLAND_DISPLAY=wayland-misty-wdspike`,
  `XDG_RUNTIME_DIR` matching the compositor, and `GTK_IM_MODULE` / `QT_IM_MODULE`
  / `XMODIFIERS` unset.
- `fcitx5-remote -s mozc` on the same private bus.
- The host started with `GTK_IM_MODULE` / `QT_IM_MODULE` / `XMODIFIERS` unset
  and `--keyboard exclusive`.

Sending synthetic keycode 38 (`A`) followed by keycode 36 (`Enter`) produced
`compositionupdate "あ"` then `compositionend "あ"`, and `/api/ime` showed one
parented IME popup with a layer-local cursor rectangle.

## Caveats

- `WEBKIT_DISABLE_DMABUF_RENDERER=1` was needed only for the nested winit
  environment (Misty logged missing `EGL_WL_bind_wayland_display`). Test the
  default DMA-BUF path on real DRM before production use.
- Production pages must be loaded from `/ui/webdesk/` with the origin/capability
  policy from `docs/security.md`, not `file://`.
- This harness has one surface, no manifest parsing, no SDK, and no crash
  supervision; those belong to the Phase 1 host.
