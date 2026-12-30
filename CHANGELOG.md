# Changelog

## Unreleased

### Fixed

- Template state SSE updates no longer bump the host mirror generation. This
  stops `broadcast_state` from sending a full `state.reset` snapshot (windows,
  outputs, providers, etc.) in addition to the lightweight `template.state`
  event on every compositor transition, removing duplicate JS evaluation from
  the animation critical path.

### Added

- WebDesk design guide (`docs/design-guide.md`): design principles, surface
  composition, color/typography/spacing/motion tokens, component catalog, SDK
  functions/events/types, accessibility, recipes, and review checklists.
- Strongly typed SDK declarations: `MistyWindow`, `MistyOutput`, `ThemeState`,
  `WebdeskTemplateState`, `StatsSnapshot`, `HostInfo`/`HostDiagnostics`,
  `WebdeskEventMap`, typed `on()` overloads, and precise method return types;
  added `stats.get()` to the SDK/mock and `typecheck:sdk` to local checks.
- Expanded template TypeScript declarations (`src/template/misty.d.ts`) for
  layout options/helpers, input policy, window rules, theme, layer/tile specs,
  timelines, and typed template events.
- Template guide (`docs/template-guide.md`) and daily operations guide
  (`docs/operations.md`) covering custom templates, manifest/providers,
  native/WebKit backgrounds, SDK events, external clients, backup, updates,
  and troubleshooting.
- Device verification now checks per-workspace template layout state and
  active reference manifest features (native background + overlay hidden cache).
- Overview window rows can be dragged onto workspace tiles to move windows
  between workspaces (`windows.moveToWorkspace`).
- Host forwards fine-grained window events (`windows.opened` / `windows.closed`
  / `windows.updated` / `windows.focused`) to initialized visible WebViews.
- Workspace-specific layout policy: `layout.set` / `layout.cycle` now persist
  `mode` / `gap` per workspace in `workspaceLayouts`; switching workspaces
  restores and publishes that workspace's layout (with the previous single
  layout as fallback for untouched workspaces). Includes template tests and
  mock support.
- Performance regression gates: `scripts/perf-host.sh` accepts
  `PERF_MAX_IDLE_CPU_PCT`, `PERF_MAX_IDLE_PSS_MB`, `PERF_MAX_ANIM_CPU_PCT`,
  and `PERF_MAX_ANIM_PSS_MB`; baseline numbers are recorded in
  `docs/performance.md`.
- SDK partial-event API: `onStats`, `onProviders`, and `onVisibility` were
  added alongside `stats.snapshot()`. The SDK merges `stats.reset` /
  `providers.reset` into `snapshot()` without triggering `onState`, and the
  browser mock now emits those events (plus `surface.visibility`) for local
  development and tests. `HostDiagnostics.surfaces` includes `hidden`.
- Workspace integration with Core: the template reads `Misty.workspace()` as
  the authoritative active workspace, follows `state-changed.workspace`, and
  Core now hides stale-workspace windows before running JS layout.
- Overlay/surface lifecycle cache: `hiddenCacheMs` on a manifest surface keeps
  a hidden WebView warm (window unmapped, snapshots paused) for a bounded time,
  so repeated show/hide cycles avoid respawning the WebKit process. The
  reference overlay uses a 5 s cache.
- Native/WebKit selectable background engine:
  - manifest surface field `"engine": "native" | "webkit"` (default `webkit`)
  - `"engine": "native"` draws workspace palettes, HUD, and transitions in the
    host with GTK/Cairo (no WebKitWebProcess); configured via `nativeBackground`
  - `"engine": "webkit"` keeps full HTML/CSS/JS backgrounds (GIF, canvas/WebGL,
    interactive backgrounds) by setting `engine` on the background surface
  - the reference WebDesk template defaults to `native` and keeps
    `background.html` for opt-in WebKit mode

## 0.1.2 (2026-12-22)

### Fixed

- Provider change detection compares status/value/error instead of the polling
  timestamp, so unchanged poll results no longer bump the provider generation
  and the unit test is no longer timing-flaky.
- CI workflow: use the existing `DeterminateSystems/nix-installer-action@v23`
  instead of a non-existent `@v31`, pass the supported `extra-conf` input
  (previously `extra_nix_config` was silently ignored), bump
  `actions/checkout`/`setup-node` to v7, and add a `devShells.host` shell so the
  host unit-test step has the GTK/WebKit runtime libraries. Verified locally
  with `nix flake check`, the devShell SDK build/tests, and
  `nix develop .#host --command 'cd host && cargo test'`.

### Added

- **Window management API (Phase 9)**:
  - host/SDK `windows.setFlags` (`floating: {x,y,w,h}|null`, `minimized`,
    `alwaysOnTop`, `workspace`), `windows.move(id,x,y)`, and
    `windows.resize(id,w,h)`. Params are strictly validated (known keys, integer
    ranges), the window must exist in `/api/windows`, and commands map to Misty
    `/api/window/flags`. SDK mock supports them and updates snapshots.
  - Reference Template policy commands `input.policy.set` (drag/resize
    buttons+mods, click policy -> `Misty.setInputPolicy`) and
    `window.rules.set` (validated array of <=64 rules -> `Misty.setWindowRules`),
    persisted and published as `inputPolicy` / `windowRules` in template state;
    saved policy is re-applied on Template load.
  - Reference overlay window row now has a Float/Tile sample action using
    `windows.setFlags`.
  - Protocol/manifest/security docs updated; nested E2E adds a `windows-probe`
    verifying capability denial, parameter validation, and missing-window
    `not-found`; host unit tests cover payload validation and geometry helpers.
- **Design philosophy update**: notifications, system tray, launcher, IME, and
  settings GUIs are explicitly *not* WebDesk features; WebDesk provides the base
  for borrowed external clients. Compositor window-management features (drag,
  resize, float, workspace move, rules, keybindings) are code-customizable via
  typed APIs and scripts; target users are Linux users who code.
- Phase 8 device-matrix tooling: staged `MISTY_SCALE=1.25` and swaylock-allowlist
  NixOS generations are prepared on the reference device; fractional scale
  (1.25) and 2-output hotplug **and** hot-unplug were verified on the real DRM
  session (`docs/phase8-report.md`).
- `scripts/device-verify-webdesk.sh` gained `WAIT_OUTPUTS`/`WAIT_TIMEOUT`
  (wait for a hotplugged second output) and `EXPECT_LOCK` (session-lock state
  check) so the fractional-scale, multi-output and swaylock verifications can be
  driven from one command; `docs/device-verification.md` documents the prepared
  device variants (`-scale`, `-lock`).
- Host diagnostics: `host.info` now embeds a `diagnostics` object and a new
  capability-gated `host.diagnostics` method reports uptime, live surfaces and
  WebKit content-process termination counters (crash/kill) with the last
  termination reason. SDK/mock expose `host.diagnostics()`.
- GitHub Actions CI (`.github/workflows/ci.yml`): Node SDK/template jobs and a
  Nix job running `nix flake check`, the devShell test suite and host unit
  tests. The nested-session E2E stays a local/device step because it needs a
  parent Wayland session.
- Release notes for v0.1.1 (`docs/release-notes-v0.1.1.md`).

## 0.1.1 (2026-12-21)

### Fixed

- NixOS `programs.mistyWebdesk` now merges `programs.misty.settings` under
  WebDesk overrides, defaults `templateDir` to bundled WebDesk templates
  instead of a potentially unrelated Core template directory, and adds
  `autostartIme` (default true) to start/supervise fcitx5-with-addons when
  `i18n.inputMethod` is configured for fcitx5.
- `scripts/device-verify-webdesk.sh` uses Python 3 only (no Node.js on the
  device) and recognizes the `.fcitx5-wrapped` process comm.
- Verified live after user switch/re-login: auto-started fcitx5 + mozc
  preedit/candidate/commit (`あ`), `EXPECT_FCITX5=1` device verification
  `DEVICE VERIFY OK (0 warning(s))`, inherited Core settings and bundled
  template path in the generated session launcher.

## 0.1.0 (2026-12-21)

### Added

- **Peripheral/dialog denials (Phase 6)**: WebView signals now cancel file/color
  choosers, close script dialogs (confirm=false/prompt="", async close after
  returning TRUE), reject printing and notifications, and harden settings
  (file URL access, data-URL top navigation, encrypted media, media stream,
  clipboard JS access, automatic windows). Security probe verifies geolocation
  denial, confirm/alert dismissal, and file-chooser click handling.
- **Engine isolation / rich content (Phase 5)**: production CSP now uses
  WebKitGTK's header-like `default-content-security-policy` property (applies to
  all loaded content/navigation, includes `frame-ancestors 'none'`) instead of
  bootstrap meta injection. The host creates a dedicated `WebKitNetworkSession`
  with `$XDG_STATE_HOME/misty-webdesk/webkit-data` and
  `$XDG_CACHE_HOME/misty-webdesk/webkit-cache` (ephemeral fallback). Nested E2E
  verifies Canvas 2D and WebGL2 context creation + pixel readback under the
  production CSP, and avoids WebKit restricted ports for test bridges.
- **User-defined providers (Phase 4)**: manifest `providers` supports `file`
  (absolute path, bounded read) and shell-free `command` (argv list, timeout,
  64 KiB stdout cap) sources with `text`/`json` formats and periodic polling.
  New `providers` capability gates both `snapshot.providers` and
  `providers.list`/`providers.get`; results are read-only and errors expose
  only a stable message. SDK adds `providers.list/get/snapshot`, mock provider
  data, and the reference panel/overlay display the `loadavg` provider.
- Rust `webdesk-host` using WebKitGTK 6.0 + GTK4 + `gtk4-layer-shell`, serving
  the active Template manifest as layer-shell surfaces.
- Reference `webdesk` Template with declarative layout policy, panel, overview,
  launcher/search, layout controls, theme/motion handling, and browser mock
  preview (`npm run dev`).
- Misty WebDesk SDK + mock provider (`sdk/`) and TypeScript template build.
- Nix flake package/checks, `programs.mistyWebdesk` NixOS module, and Ly/greetd
  session wrapper with host supervision.
- Automated nested-session E2E (`scripts/e2e-host.sh`) and security probe suite
  (`tests/e2e/security/`).
- Performance measurement script (`scripts/perf-host.sh`) with idle and
  full-screen animation scenarios.
- Read-only real-device verification script (`scripts/device-verify-webdesk.sh`)
  and procedure (`docs/device-verification.md`).
- Security verification checklist (`docs/security-checklist.md`) and Phase 3
  report (`docs/phase3-report.md`).

### Changed

- Host startup waits for the bridge token/endpoint under session supervision.
- Host reconciles per-output layer surfaces on monitor hotplug.
- `windows.moveToWorkspace` is implemented via `/api/window/flags`.
- Reference background uses static gradient layers for near-zero idle cost
  (replacing the large animated CSS blur glows).
- Host diagnostics log SSE reconnects and denied operations without secrets.

### Security

- URL-parsed navigation allowlist with same-origin/path checks and repeated
  percent-decoded traversal rejection.
- Host method allowlist plus per-surface capability enforcement.
- 64 KiB page-message limit and per-surface 30/s rate limit (30 token burst).
- Production CSP (`connect-src 'none'`, external scripts/objects/frames/workers
  blocked); delivered via bootstrap meta in Phase 3 and upgraded to WebKitGTK's
  header-like `default-content-security-policy` in Phase 5.
- `MISTY_BRIDGE_TOKEN` removed from host environment before WebKit child
  startup; `BridgeConfig` debug output redacted; engine children verified free
  of the token.
- Download-start cancelled, new-window creation denied, permission requests
  denied, developer extras disabled by default.

### Validation

- Host unit tests (12), SDK/layout tests (5), manifest/template checks.
- Full nested E2E: reference vertical slice, host and WebKitWebProcess crash
  recovery, security probes, token isolation, SSE reconnect, providers, CSP,
  Canvas/WebGL2, dialog/peripheral denials.
- Nested performance baseline recorded (idle host tree ~1.8–3.0% CPU).
- Real DRM eDP session validated (`docs/device-verification-report.md`):
  default DMA-BUF, dedicated WebKit profile, Overview/Esc/focus return,
  layout/workspace clicks, fcitx5 + mozc Japanese preedit/candidate/commit,
  host restart supervision, idle CPU 3.20% / last_frame 0.5 ms, errors 0.
  2-output/physical hotplug and fractional-scale re-login checks remain pending
  because only eDP-1 is connected.
- `scripts/device-verify-webdesk.sh` now uses `python3` instead of Node.js for
  JSON/process checks so it runs on the device without Node installed.
