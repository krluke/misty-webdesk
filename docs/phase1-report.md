# Phase 1 Progress Report (Vertical Slice Prototype)

> **Status: Prototype implemented and validated on a nested Misty session
> (2026-12-21)**
> Scope: Misty Core generic primitives, Rust `webdesk-host`, reference `webdesk`
> Template, Web UI, SDK/mock, and an end-to-end vertical-slice smoke test.

## 1. Delivered

### Misty Core (generic primitives, API `1.1.0` additions)

- **Template control channel**
  - `POST /api/template/event` `{name,payload}` (authenticated mutation, payload
    limit 256 KiB, name ≤ 128 bytes) delivers `{type:"template-event",name,payload}`
    to `Misty.on("template-event", cb)` and SSE `/events`.
  - `Misty.publishTemplateState(state)` publishes a runtime snapshot (≤ 512 KiB);
    `GET /api/template/state` returns `{template,revision,state}` and SSE emits
    `{type:"template-state",template,revision,state}`.
  - Config reload resets template state/revision and emits `template-reloaded`.
  - Invalid/oversized publishes are rejected without advancing revision.
- **External state-change notification**
  - `state-changed` SSE/js event with `{appliedSeq,domains}` for windows, outputs,
    and workspace changes, coalesced to at most ~10 Hz.
- **Layer-shell focus lifecycle**
  - A persistent layer surface that changes `keyboard_interactivity` to `none`
    now releases keyboard focus back to the active window or the next exclusive
    layer (previously only destroy could restore focus).
- **`/ui/*` static delivery for Web builds**
  - Added MIME types for `.mjs`, `.wasm`, fonts, webp/jpeg/gif/avif/ico, media
    and source maps.
  - `/ui/*` responses include `Cache-Control: no-cache` and
    `X-Content-Type-Options: nosniff`.
- **Tests**
  - `template_state_publish_updates_snapshot_and_event`
  - `ui_static_assets_have_web_mime_types_and_no_cache_headers`
  - `cargo test --locked`: 529 unit tests passed; `--features drm`: 548 passed.
  - `cargo clippy --locked --all-targets` default and drm: clean (only existing
    third-party smithay warnings).

### `misty-webdesk`

- **Rust `webdesk-host`** (`host/`)
  - GTK4 `ApplicationWindow` + WebKitGTK 6.0 (`webkit6` crate) + `gtk4-layer-shell`.
  - Loads `ui/webdesk/webdesk.json` from the active Template via bridge `/ui/`
    (or `--manifest`), validates versions/surfaces/anchors/capabilities.
  - Creates per-output layer surfaces: namespace, layer, anchors, margins,
    exclusive zone, keyboard mode and default size.
  - Injects `window.__webdesk` RPC bootstrap via `webkit_user_script_new` with
    NULL allow/block lists (empty Rust slices would mean "allow no URLs").
  - Page handshake on `DOMContentLoaded` (`kind:"ready"`) + initial snapshot
    init; asynchronous reply dispatch and state push via queued
    `evaluate_javascript`.
  - Navigation policy blocks non-`/ui/webdesk/` navigation and new windows;
    permission requests are denied; developer extras disabled by default.
  - Capability enforcement per surface; no bridge token, raw HTTP proxy, eval,
    or arbitrary spawn is exposed to pages.
  - Background SSE listener refreshes bridge snapshots; lazy 1 Hz stats refresh;
    command worker thread; reconnecting event stream with `bridge-connected`
    full refresh.
  - Overlay surfaces can be created/removed with `surface.show/hide`.
- **Reference Template** (`templates/webdesk/`)
  - `template.json`, `config.js`, `lib/layout.js`
  - Layout policy modes `columns`, `grid`, `master` with gap 0–48; state loaded
    via `Misty.loadState`, persisted via `Misty.saveState`, published with
    `Misty.publishTemplateState`.
  - `Misty.on("template-event")` handles `layout.set`, `layout.cycle`, `layout.get`.
  - `ui/webdesk/webdesk.json`: background (`background`, all anchors), panel
    (`top`, 40 px, exclusive zone 40, `on_demand`), hidden overlay (`overlay`,
    all anchors, `exclusive`).
  - `ui/webdesk/index.html` + `app.js` + `style.css` + `background.html`:
    - panel: brand, workspace buttons, layout mode/gap controls, active window,
      CPU/MEM/clock widgets, Overview button
    - overlay: workspace grid, window list (focus), layout editor, launcher/search
      input with app filtering/Enter launch, Esc close
- **SDK** (`sdk/`)
  - `misty-webdesk-sdk.js` + `.d.ts` + `package.json`: wraps bootstrap, state
    subscription, windows/workspace/template/apps/stats/surface/theme/host API.
  - `createMockWebdesk()` in-memory mock provider for browser development.
  - `sdk/test.mjs`: 2 Node tests passed.
  - `scripts/sync-sdk.sh` copies canonical SDK into the reference template UI.

## 2. Validation performed

Environment: local NixOS, nested Misty (winit) on niri, dedicated socket/port
`wayland-misty-wdspike` / `3945`, WebKitGTK 6.0 host, isolated fcitx5+mozc
session.

1. Misty loaded the `webdesk` Template and published
   `{"layout":{"mode":"columns","gap":12}}` at `revision=1`; `/api/errors` 0.
2. Host loaded manifest and created:
   - `webdesk-background`: `layer=background`, 945x1143, full anchors
   - `webdesk-panel`: `layer=top`, 945x40, exclusive zone 40, `on_demand`
   - `/api/outputs` usable area changed to `usableY=40, usableH=1103`.
3. Two `foot` windows were opened and arranged by Template `columns` mode using
   usable area: x=0/w=467 and x=479/w=467, y=40/h=1103 (gap 12).
4. `POST /api/template/event`:
   - `layout.set {mode:"grid",gap:20}` -> state revision 2 and window relayout
   - `layout.cycle` -> `master/20` -> revision 3, windows 555px + 370px with gap 20
5. Web UI pointer interaction (synthetic non-forward motion + forwarded button):
   - clicking layout mode cycled `master -> columns -> grid`, bridge event applied
     and panel state updated
   - clicking workspace button activated workspace 1
   - clicking Overview created `webdesk-overlay` and loaded the overlay page
   - typing in overlay search updated filter (`search input chars=1`)
   - Enter launched the first app result and hid the overlay (window destroy
     removed layer surface from `/api/layers`)
   - Esc also closes the overlay and removes its layer surface
6. Japanese IME:
   - isolated fcitx5 (real ELF allowlisted) + mozc on private D-Bus
   - overlay search input focus caused `/api/ime.keyboard_grabbed=true`
   - keycode 38 produced `compositionstart` + `compositionupdate chars=1` and
     preedit count update (`search input chars=2`); keycode 36 committed
     `compositionend chars=1 valueChars=2` and launched the filtered app.
7. Host-side checks observed:
   - `wl_keyboard.enter`/`key` to the layer surface (after using
     `GtkApplicationWindow`; a plain `Gtk::Window` did not receive GTK key focus)
   - WebView page load + bootstrap + init + state push/events + RPC replies
   - no `/api/errors` during the tested flows
8. Discovered/fixed while testing:
   - WebKit user-script allow-list `&[]` in the Rust binding produced an empty
     allow list; switched to FFI `webkit_user_script_new` with NULL lists.
   - `Mirror::snapshot` re-locked the mirror mutex (`host_info`), causing a
     deadlock; inlined host info construction.

## 3. Deferred / not yet validated

- **Real DRM output** with default WebKitGTK DMA-BUF renderer (nested winit
  needed `WEBKIT_DISABLE_DMABUF_RENDERER=1` due missing parent EGL extension).
- Real fcitx5 on the DRM/DRM-session path; multi-output hotplug and fractional
  scale for the WebDesk host.
- Phase 2 items: TypeScript build pipeline/mock dev server, NixOS module/session
  wrapper and host supervision, real setting for overlay geometry, more complete
  reference desktop UX, automated host E2E suite, full security/perf checklist.
- Overlay currently maps at `y=40` (below the top exclusive zone) because the
  layer-shell arrange reserves the top panel zone for later layers; decide
  whether reference overlay should draw under/over panel or offset explicitly.

## 4. Next actions

1. Validate DMA-BUF rendering and IME on the real DRM session with the user
   (without disturbing the active Ly session until the test window is ready).
2. Add Phase 2 Nix package + NixOS module and session wrapper/supervision.
3. Add automated Core E2E + host smoke scripts for the new APIs and vertical
   slice, then build out the reference UI and TS/mock workflow.
