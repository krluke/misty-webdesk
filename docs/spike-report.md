# Phase 0 Engine Spike Report

> **Status: Completed for the initial vertical-slice decision (2026-12-21)**
> Scope: validate WebKitGTK + `gtk4-layer-shell` against Misty and evaluate WPE
> WebKit availability in the NixOS environment before starting the Phase 1 host.

## 1. Conclusion

**Use WebKitGTK (`webkitgtk-6.0`) + GTK4 + `gtk4-layer-shell` as the Phase 1
host engine.**

The minimal C spike successfully ran against a nested Misty session and
demonstrated all required basics:

- `wlr-layer-shell` creation (`layer=top`, `anchor=top/left/right`, size 945x72,
  `exclusive_zone=72`) and Misty `usable` area update
- local HTML/CSS/JS page load in `WebKitWebView`
- WebKit script message bridge to the host process
- keyboard input delivery with `keyboard=exclusive`
- click-to-focus delivery with `keyboard=on_demand`
- Japanese IME composition and commit through an isolated fcitx5 + mozc session
- IME popup tracking on a layer-shell surface (`/api/ime` reported `popups=1`
  with a layer-local cursor rectangle)
- zero Misty errors during the checks

WPE WebKit is **not packaged in the available nixpkgs** (only `libwpe` and
`libwpe-fdo` are present). A WPE host would require packaging/building the engine
from source plus implementing/chaining a Wayland layer-shell, input, IME, and
accessibility host. That is not justified for the Phase 1 vertical slice,
especially after WebKitGTK passed the critical checks. Keep the host engine
boundary isolated so WPE can be revisited later only if a packaged engine and a
clear resource/feature advantage appear.

## 2. Environment

- Host: NixOS, Linux 6.18.55, AMD Radeon 840M graphics, local niri Wayland session
- Misty Core: `/home/krluke/Personal/Compositor` at commit `38c166c`
  (`target/debug/misty-compositor`, nested `winit` backend)
- Nested Misty output: `misty-winit-0`, 945x1143 logical px, scale 1.0
- Dedicated nested resources:
  - `MISTY_SOCKET=wayland-misty-wdspike`
  - `MISTY_BRIDGE_PORT=3945`
  - dedicated token
  - `MISTY_BACKEND=winit`, `MISTY_NO_FULLSCREEN=1`
- Packages:
  - GTK `4.22.5`
  - WebKitGTK `2.54.1` (`abi=6.0`)
  - `gtk4-layer-shell` `1.3.0` (advertised layer-shell protocol version 4)
- IME:
  - fcitx5 `5.1.19` (with-addons wrapper; real ELF allowlisted via
    `MISTY_IME_CLIENTS`)
  - mozc addon
  - private `dbus-daemon` session and isolated `XDG_CONFIG_HOME`
  - mozc input method selected with `fcitx5-remote -s mozc`

## 3. Spike harness

Source: [`spike/webkitgtk/`](../spike/webkitgtk/README.md)

The C harness creates exactly one layer-shell window and one `WebKitWebView`.
It logs page script messages to stdout and forwards them via a `webdesk` WebKit
script message handler. It is intentionally minimal and not the final host.

Key CLI options used:

- `--url` (loaded `fixture.html` via `file://` for the spike)
- `--namespace webdesk-spike`
- `--layer top`
- `--anchor left,right,top`
- `--height 72 --exclusive-zone 72`
- `--keyboard exclusive|on_demand|none`

`fixture.html` posts `ready`, focus/blur, keydown, input, and composition events
(`compositionstart` / `compositionupdate` / `compositionend`) to the host.

## 4. Results

### 4.1 Layer shell and compositor state

With `--layer top --anchor left,right,top --height 72 --exclusive-zone 72`:

- `/api/layers`:
  - `namespace="webdesk-spike"`, `layer="top"`
  - `x=0, y=0, w=945, h=72`
  - `exclusive_zone=72`
  - `anchor={top:true,left:true,right:true,bottom:false}`
  - `keyboard="exclusive"` or `"ondemand"` (observed API formatting)
- `/api/outputs` after mapping:
  - before: `usableY=0, usableH=1143`
  - after: `usableY=72, usableW=945, usableH=1071`
- `/api/errors`: `{"errors":[],"count":0,"current":[]}`

### 4.2 Web content and host bridge

The fixture loaded and reported:

- `ready` message with title `WebDesk WebKitGTK Spike` and `webkitBridge: true`
- `input-focus` after page load (`autofocus` + `input.focus()`)
- WebKit user agent: `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 ...`

The host received messages through `script-message-received::webdesk` using
`JSCValue` (WebKitGTK 6.0 API).

### 4.3 Keyboard input

**Exclusive mode** (`--keyboard exclusive`):

- Focus acquired on map.
- Synthetic `/api/input` key `code=30` press/release was delivered to the page:
  - `keydown key="u" code="KeyU"`
  - `input value="u" composing=false`

**On-demand mode** (`--keyboard on_demand`):

- Key sent before any pointer click produced **no** page message (layer did not
  steal keyboard focus on map).
- After a forwarded pointer motion + left-button click at `(300, 36)` on the
  layer surface, a synthetic key (`code=31`) reached the page:
  - `keydown key="i" code="KeyI"`
  - `input value="i" composing=false`

This matches the expected `on_demand` click-to-focus behavior.

### 4.4 Japanese IME (fcitx5 + mozc)

Setup:

- Misty started with `MISTY_IME_CLIENTS` set to the real fcitx5 ELF path resolved
  from the NixOS wrapper (not the wrapper path).
- fcitx5 ran against an isolated `xdg_config_home` with `DefaultIM=mozc` and a
  private D-Bus session; `WAYLAND_DISPLAY` pointed at nested Misty.
- WebKitGTK host ran with `GTK_IM_MODULE`, `QT_IM_MODULE`, and `XMODIFIERS`
  unset so input used Wayland text-input-v3.
- `/api/ime` after host map: `keyboard_grabbed: true`.

Sequence with mozc selected:

1. Synthetic key `code=38` (A):
   - `keydown key="Unidentified" code="Unidentified" isComposing=false`
   - `compositionstart`
   - `compositionupdate data="あ"`
   - `input value="あ" composing=true`
   - `/api/ime` reported `popups: 1`, `popup_list[0].has_parent: true`, and
     `text_input_rectangle={x:209,y:25,width:2,height:22}` (layer-surface-local).
2. Synthetic key `code=36` (Enter):
   - `input value="" composing=true` (preedit update)
   - `input value="あ" composing=true`
   - `compositionend data="あ" value="あ"`

No `ime global denied` messages appeared in the Misty log and `/api/errors`
remained empty.

## 5. Limitations / follow-up checks

- This was a **nested winit** test. Real DRM output, physical input, 2 outputs,
  fractional scale, and real fcitx5 version parity still need verification in
  Phase 1.
- The spike set `WEBKIT_DISABLE_DMABUF_RENDERER=1` because nested Misty's winit
  EGL initialization logged:
  `bind_wl_display failed, GPU clients may not work: EglExtensionNotSupported(["EGL_WL_bind_wayland_display"])`.
  The default DMA-BUF renderer path must be tested on the real DRM backend and
  must not be disabled in production without evidence.
- The page was loaded via `file://` for harness convenience. Production must load
  only the active Template's `/ui/webdesk/` origin and enforce the policy in
  `security.md`.
- The spike creates one surface only. Manifest-driven multiple surfaces,
  per-surface capabilities, view crash restart, SDK bootstrap, and real Template
  control channel remain Phase 1 work.
- `libEGL warning: failed to get driver name for fd -1` and an accessibility bus
  warning were emitted by the spike environment; they did not prevent rendering
  or input and should be investigated when packaging/isolating the host.
- WPE was not built from source because no Nix package exists and the build +
  custom Wayland/input/IME integration cost is outside the Phase 0 timebox.

## 6. WPE dependency check

Queried the same nixpkgs used by the host/test environment:

- `nix search nixpkgs wpe` returned only:
  - `libwpe` `1.16.3`
  - `libwpe-fdo` `1.16.1`
- `nixpkgs#wpewebkit` is not an attribute.
- The `cog` attribute available in this nixpkgs is Grafana's Go `cog` tool, not
  the WPE browser launcher.

Therefore WPE requires at minimum a custom engine derivation and a dedicated
host stack. Re-evaluate only if WPE WebKit becomes available in nixpkgs or a
concrete performance/embedding requirement makes the custom packaging worthwhile.

## 7. Next actions (Phase 1)

1. Start the real Rust `webdesk-host` crate using GTK4/WebKitGTK + layer-shell,
   with engine-specific code isolated behind a host module boundary.
2. Implement manifest parsing, multi-surface creation, bootstrap injection, and
   bridge client from `docs/protocol.md` / `docs/manifest.md`.
3. Implement Misty Core C-1..C-4 primitives (Template control channel,
   state-changed events, layer focus/IME lifecycle, `/ui` MIME/cache) and their
   regression tests.
4. Build the `webdesk` reference Template + SDK mock workflow and run the
   vertical-slice acceptance checks from the implementation plan.
