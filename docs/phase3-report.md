# Phase 3 Progress Report (Quality, Security, Performance & Release Prep)

> **Status: Automated Phase 3 work completed (2026-12-21)**
> Scope: host security hardening, automated nested-session E2E and security
> probes, performance measurements, device verification tooling, and `v0.1.0`
> release preparation. Real DRM/DMA-BUF/fcitx5/2-output validation still
> requires a logged-in device session (user-run rebuild/login).

## 1. Delivered

### Host hardening (`host/`)

- **Navigation policy** now parses the allowed UI base and candidate URI with
  `url::Url`, requires the same scheme/host/port, rejects credentials and
  backslashes, and blocks `.` / `..` segments including repeated percent-encoded
  forms (for example `%2e%2e`, `%252e%252e`, `..%2f`).
- **Host method allowlist** plus per-surface capability checks are both enforced
  before dispatch; denied unknown methods and denied capabilities are logged with
  the surface id and method name only (no payloads or token).
- **Page message size limit**: messages over 64 KiB are dropped with a diagnostic
  before JSON parsing; payloads/template names retain their existing bounds.
- **Per-surface rate limit**: token bucket of 30 invocations with 30/s refill;
  excess calls receive `rate-limited` without affecting the host.
- **Token isolation**: `MISTY_BRIDGE_TOKEN` is removed from the host process
  environment after `BridgeConfig` is loaded and before any GTK/WebKit child is
  spawned; `BridgeConfig`'s `Debug` output redacts the token. WebKit helper
  processes no longer inherit it.
- **Engine hardening**: download-start is cancelled, new-window creation and
  permission requests are denied, developer extras remain disabled, and the
  injected bootstrap installs a production CSP meta policy at document start in
  `<head>` (before page scripts):
  `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';
  img-src 'self' data:; font-src 'self'; connect-src 'none'; media-src 'self';
  object-src 'none'; frame-src 'none'; worker-src 'none'; base-uri 'none';
  form-action 'none'`.
  WebKitGTK 6.0 cannot add arbitrary response headers to Misty's static `/ui`
  responses, so this startup meta injection was the Phase 3 delivery mechanism;
  Phase 5 replaced it with the header-equivalent
  `default-content-security-policy` property. Pages keep scripts external.
- **Diagnostics**: SSE reconnect logs `bridge event stream connected`; denied
  capability/method, oversized message, and rate-limit events are visible in
  host logs without secrets.
- **SDK completion**: `windows.moveToWorkspace` is now implemented by the host
  via `POST /api/window/flags` (`{id, workspace}`).
- **Reference background**: replaced the large animated CSS `blur()` glows with
  static radial-gradient layers. Idle host CPU dropped from ~104% to ~2.2% in
  the nested performance run.

### Automated E2E and security probes (`scripts/e2e-host.sh`)

The script runs an isolated nested winit Misty session plus the real host and
now verifies:

1. Reference template vertical slice: active template, initial layout state,
   background/panel layer surfaces, panel exclusive zone (`usableY=40`), `/ui`
   MIME/cache/nosniff headers, Template events + SSE, `state-changed`.
2. Host crash isolation: killing `webdesk-host` removes layer surfaces while
   Misty stays healthy (`/api/errors` count 0); restarting recreates surfaces.
3. Web process crash isolation: killing the real `WebKitWebProcess` triggers a
   reload while the host and panel remain.
4. Security probe (`tests/e2e/security/`):
   - baseline read-only RPC works (`state.snapshot`, `host.info`,
     `surface.list`);
   - surfaces without capabilities are denied `template`, `windows`, `stats`,
     `surface.show`; unknown methods (`spawn`, `eval`, `/api/windows`,
     `host.diagnostics`) are denied;
   - a surface with only the `template` capability can update layout state, and
     an invalid empty command name returns `invalid-params`;
   - page-visible scan data (URL, DOM, cookies, storage, resources, globals,
     bootstrap function text) contains no bridge token, nor do host logs or
     WebKit child environments/command lines;
   - CSP blocks page `fetch` (`connect-src 'none'`, no request reaches the test
     server), external navigation is blocked, and scripted `window.open`
     returns blocked;
   - an 80 KiB message is dropped without crashing the host;
   - a 45-call burst receives `rate-limited` responses and the host stays up.
5. Bridge event-stream reconnect: a loopback proxy forwards to Misty but drops
   each SSE stream after 700 ms; the host reconnects at least twice, stays alive,
   recreates the reference panel, and refreshes state after a new Template event.

### Performance (`scripts/perf-host.sh`)

The script measures startup time, recursive host tree RSS/PSS/CPU, and Misty
frame stats in an isolated nested session. It also runs a full-screen CSS
animation fixture (`tests/e2e/security/animation.html`).

Measured on local NixOS/niri, nested winit Misty (software path with
`WEBKIT_DISABLE_DMABUF_RENDERER=1`), 5 s sample:

| Metric | Reference idle | Full-screen CSS animation fixture |
|---|---:|---:|
| Host ready-to-layers startup | 1323 ms | 959 ms |
| Host tree processes | 14 | — |
| Host tree RSS (sum) | 527,764 KB | 402,080 KB |
| Host tree PSS | 233,231 KB | 212,938 KB |
| Host tree CPU | 2.20% | 54.00% |
| Misty composited frames delta | 10 | 130 |
| Misty skipped frame stats delta | 265 | 131 |
| Misty last frame | 0.95 ms | 0.77 ms |
| Misty overlay | 28.39 ms | — |

Interpretation:

- Idle CPU is now ~2.2% with static background layers. CPU here is the whole
  host process tree including WebKit helper processes; PSS is a more accurate
  memory figure than summed RSS (WebKit/GTK shared pages are double-counted in
  RSS).
- The stress animation fixture intentionally animates a full-screen gradient
  layer and consumes ~54% CPU under nested winit/software rendering. Real DRM +
  GPU performance and 2-output behavior must be measured with
  `scripts/device-verify-webdesk.sh` after logging into the real session.
- Misty's own nested compositor frame cost stayed sub-millisecond (`0.77–0.95 ms`
  last frame) in both scenarios.

### Device verification tooling

- `scripts/device-verify-webdesk.sh`: read-only live-session checker (never
  starts/stops compositors, never uses sudo, never prints the token). Checks
  version/active template/template state, outputs + reserved usable area, layer
  surfaces, host process and WebKit child presence, token isolation, absence of
  `WEBKIT_DISABLE_DMABUF_RENDERER=1`, optional expected outputs/scale/fcitx5, and
  prints the manual interactive checklist.
- `docs/device-verification.md`: safe procedure for the real device, including
  NixOS module rebuild/login expectations and the remaining manual checks.

### Release preparation (`v0.1.0`)

- Versions were already `0.1.0` in `host/Cargo.toml`, `package.json`,
  `sdk/package.json`, and `nix/*.nix`; added `CHANGELOG.md`, `LICENSE` (MIT), and
  a flake `checks` output so `nix flake check` builds the packages.
- Updated `docs/security.md` and added `docs/security-checklist.md` with
  automated-vs-device evidence.
- `docs/phase3-report.md`, `host/README.md`, and `README.md` status/diagnostics
  updated.
- No tag or push was created as part of this report; tag `v0.1.0` after the
  device validation pass and user approval.

## 2. Checks run

- `nix-shell host/shell.nix --run 'cargo test --quiet'`: 8 passed.
- `nix-shell host/shell.nix --run 'cargo build --quiet'`: success.
- `npm test`: 4 passed.
- `scripts/check.sh`: template/manifest/SDK checks passed (host debug binary
  present).
- `scripts/e2e-host.sh` (inside Misty devShell): all checks passed, `E2E OK`.
- `scripts/perf-host.sh`: completed both idle and animation scenarios (numbers
  above).
- `nix build .#misty-webdesk --no-link` and `nix flake check --no-build` (final
  packaging check in this phase).

## 3. Device validation still required

The real device was not touched for session login/rebuild in this phase. After
the user rebuilds and logs into a Misty WebDesk session, run the checklist in
`docs/device-verification.md` / `scripts/device-verify-webdesk.sh`, specifically:

- NixOS `programs.mistyWebdesk` wrapper launched from Ly;
- default WebKitGTK DMA-BUF renderer (not disabled);
- real fcitx5 + mozc Japanese input in the overlay search field;
- 2 outputs + hotplug reconciliation and fractional scale;
- default background/animation CPU on real DRM/GPU and saved performance numbers;
- interactive overview/Esc/focus release and host kill/restart recovery;
- Waybar coexistence if used.

## 4. Known limitations / follow-ups

- CSP was delivered via an injected `<meta>` in `<head>` in Phase 3; this was
  replaced in Phase 5 by WebKitGTK's header-equivalent
  `default-content-security-policy` property (including `frame-ancestors
  'none'`). See `docs/phase5-report.md`.
- The scripted `window.open` security probe is blocked by WebKit before
  `connect_create` logs; the host create handler still denies all real
  new-window requests and should be observed during device interaction tests.
- Host supervision remains the NixOS session wrapper; a systemd user unit is not
  added in this phase.
- Overlay geometry (`y=40` below the top panel exclusive zone) remains the
  documented reference behavior. 
