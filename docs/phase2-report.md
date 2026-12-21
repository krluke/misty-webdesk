# Phase 2 Progress Report (UX, Dev Workflow, Packaging & Supervision)

> **Status: Prototype Phase 2 implemented (2026-12-21)**
> Scope: reference UX polish, TypeScript template build, browser mock + dev
> server, host diagnostics/multi-output handling, Nix package/NixOS module and
> session supervision. Real DRM validation remains a device-session task.

## 1. Delivered

### Dev workflow / TypeScript

- `src/template/layout.ts` + `src/template/misty.d.ts` + `src/template/tsconfig.json`
  - TypeScript source is built with `npm run build:template` (`tsc`) into
    `templates/webdesk/lib/layout.js`.
  - Reference layout now groups windows by output and emits output-local
    placements with explicit `output` names, so multi-output layouts work.
- `package.json` / `package-lock.json`:
  - `npm run build` builds template JS and syncs the SDK.
  - `npm run dev` runs the browser mock preview server.
  - `npm test` runs SDK + layout tests (4 tests).
  - `npm run check` runs `scripts/check.sh`.
- `scripts/dev-server.mjs`:
  - zero-dependency static server for `templates/webdesk/ui/webdesk`
  - serves panel and overlay mock previews (`/?surface=panel`,
    `/?surface=overlay`); no host bootstrap means the SDK automatically uses
    `createMockWebdesk()`
  - injects an auto-reload client via `/__dev/reload` SSE and watches UI files
  - syncs `sdk/misty-webdesk-sdk.js` into the template UI on start
- `tests/layout.test.mjs`: Node tests for multi-output grouping and
  `layout.set`/`layout.cycle` template events.

### Reference UI

- `app.js` applies theme variables from `snapshot.theme.global` (`accent`,
  `text`, `muted`, `background`, `panel`, `panelAlt`, `border`, `radius`,
  `font`) to CSS custom properties.
- `snapshot.motion.reducedMotion` toggles `html.reduce-motion`, disabling
  CSS animations/transitions in panel/overlay UI.
- Background page already honors `prefers-reduced-motion`.
- Existing panel/overlay UX retained: workspace bar, layout mode/gap controls,
  active window, CPU/MEM/clock, overview with workspace/window/layout/app
  launcher and IME search field.

### Host (`host/`)

- `--check-manifest PATH_OR_URL` validates and reports manifest surfaces
  without starting GTK (used by `scripts/check.sh`).
- Waits for `$XDG_RUNTIME_DIR/misty-bridge-token` when started by a session
  wrapper before reading bridge configuration.
- Monitor hotplug reconciliation: attaches to `GdkDisplay::monitors()`
  `items-changed` and creates/removes per-surface views when outputs appear or
  disappear (unit/evaluation verified, real hotplug device test pending).
- Unused diagnostic logging removed; `WEBDESK_DEBUG=1` enables WebKit console
  output when needed.
- `--check-manifest` smoke: `OK: manifest version 1 with 3 surface(s)`.

### Nix packaging / NixOS integration

- Root `flake.nix` + `flake.lock`:
  - `packages.<system>.webdesk-host`: Rust host built with
    `rustPlatform.buildRustPackage`, GTK4/WebKitGTK/gtk4-layer-shell inputs,
    lockfile checked, tests run.
  - `packages.<system>.misty-webdesk`: host symlink + reference template under
    `share/misty-webdesk/templates/webdesk`.
  - `devShells.default`: cargo/gtk/webkit/nodejs/typescript.
- `nix/module.nix` (`programs.mistyWebdesk`):
  - options: `enable`, `package`, `compositor`, `templateDir`, `templates`,
    `settings`
  - generates a `misty-webdesk-session-<template>` wrapper that:
    1. exports configured settings and `MISTY_TEMPLATE_DIR`
    2. starts `misty-compositor --template <name>`
    3. waits for the bridge token + `/api/version` to answer
    4. starts `webdesk-host` with `WAYLAND_DISPLAY=$MISTY_SOCKET`
    5. restarts `webdesk-host` if it exits while the compositor is alive
    6. tears down both cleanly on exit/signal
  - generates Ly/greetd `.desktop` session entries with spaceless store paths
- Verification:
  - `nix build .#misty-webdesk` succeeded (host release build + unit tests +
    wrapper/package assembly).
  - NixOS module evaluation with Core's `nixosModules.misty` produced
    `["misty-webdesk-session-webdesk"]`.

## 2. Checks run

- `npm run build`: template TS emission + SDK sync succeeded.
- `npm test`: 4 passed (2 SDK mock, 2 template layout tests).
- `scripts/dev-server.mjs`: served panel HTML with reload injection and SDK
  with `text/javascript`; `/__dev/reload` SSE connected.
- Host: `cargo test` 3 passed; `cargo check` clean after cleanup.
- Nix: `nix build .#misty-webdesk` succeeded; NixOS module eval produced the
  expected session package.

## 3. Deferred / device validation

- Real DRM + default WebKitGTK DMA-BUF renderer verification was not run in
  this phase: SSH to the device showed only the Ly login screen (no active
  Misty session), and we did not start/change a logged-in session. Nested
  winit still needs `WEBKIT_DISABLE_DMABUF_RENDERER=1`.
- Multi-output hotplug and real fcitx5 on the DRM session need device
  validation once a test session can be launched without disturbing the user's
  active session.
- NixOS module wrapper was evaluated, not booted through Ly; installation
  requires the user's NixOS configuration rebuild/reboot.
- Overlay geometry (`y=40` under the top exclusive zone) remains as documented
  in the Phase 1 report; the reference overlay intentionally leaves the panel
  visible.
- Host multi-output hotplug creates/destroys views but was not exercised with
  two physical outputs yet.

## 4. Next actions (Phase 3 / device pass)

1. On the device (user-run rebuild/login): test NixOS module session wrapper,
   WebKitGTK DMA-BUF rendering, fcitx5 Japanese input, 2 outputs, fractional
   scale, host kill/restart recovery and Waybar coexistence.
2. Add automated host smoke/E2E scripts for vertical slice and security checks
   (token isolation, navigation blocking, capability denial).
3. Performance pass: host idle RSS/CPU, startup time, frame impact and
   full-screen animation behavior against Misty performance targets.
4. Release packaging/docs cleanup and `v0.1.0` tag.
