# WebDesk Security Verification Checklist (Phase 3)

Status legend: **PASS (automated)** = exercised by unit/nested E2E in this
repository; **PENDING (device)** = requires the real logged-in DRM session and
is listed in `docs/device-verification.md`.

## 1. Token isolation

- [x] **PASS (automated)** — security probe page scans `location.href`, DOM,
  `document.cookie`, `localStorage`, `sessionStorage`, resource entries,
  globals, and bootstrap function text; the bridge token is absent from all of
  them (`scripts/e2e-host.sh`, `tests/e2e/security/probe.js`).
- [x] **PASS (automated)** — host logs contain no token (`scripts/e2e-host.sh`).
- [x] **PASS (automated)** — host removes `MISTY_BRIDGE_TOKEN` from its
  environment before WebKit starts; all WebKit helper process environments and
  command lines are checked to have no token (`check_child_token_isolation`,
  and the unit test for `BridgeConfig` `Debug` redaction).
- [x] **PASS (automated)** — `BridgeConfig` debug formatting redacts token
  (`bridge_config_debug_redacts_token`).
- [x] **PASS (device)** — `scripts/device-verify-webdesk.sh` on the real WebDesk
  DRM session returned `DEVICE VERIFY OK` (host children, token absence, WebKit
  processes, dedicated profile dirs; token not printed). See
  `docs/device-verification-report.md`.

## 2. Origin, navigation, and network policy

- [x] **PASS (automated)** — unit tests reject external schemes/hosts/ports,
  credentials, backslashes, `..`, `%2e%2e`, `%252e%252e`, `..%2f`, and sibling
  `/ui/webdesk-evil/` paths; allowed query strings still load
  (`navigation_only_allows_ui_base_without_traversal`).
- [x] **PASS (automated)** — probe page assigns external `location.href`; host
  logs `blocked navigation outside ui base` and the page remains on its origin.
- [x] **PASS (automated)** — bootstrap inserts production CSP meta into `<head>`
  at document start; probe page fetch is refused, request never reaches the test
  server, and the CSP violation is logged (`csp-meta`, `csp-fetch`).
- [x] **PASS (automated)** — scripted `window.open` returns blocked; host
  `connect_create` always denies and logs new-window requests.
- [ ] **PENDING (device/manual)** — observe a real user-click external link/new
  window and file picker/download denial on the device session if such content
  is added; reference UI has none.

## 3. Capability enforcement

- [x] **PASS (automated)** — manifest parser tests reject unknown capabilities,
  duplicates, bad pages, and exclusive zones on wrong layers
  (`manifest.rs::capability_enforcement_covers_baseline_and_prefixes` and
  related tests).
- [x] **PASS (automated)** — a probe surface with no capabilities can call only
  baseline `state.snapshot`/`host.info`/`surface.list`; it receives `forbidden`
  for `template.command`, `windows.focus`, `stats.subscribe`, `surface.show`/`surface.setKeyboard`/`surface.setInput`,
  `spawn`, `eval`, `/api/windows`, and `host.diagnostics`.
- [x] **PASS (automated)** — a surface with only `template` can update template
  state via `template.command`, while `windows.focus`/`stats.subscribe` are
  denied; empty command name returns `invalid-params`.
- [x] **PASS (automated)** — host method allowlist unit tests reject unknown and
  raw bridge paths; `windows.moveToWorkspace` is allowlisted and mapped only to
  `/api/window/flags`.

## 4. Parameter, size, and rate limits

- [x] **PASS (automated)** — 80 KiB page message is dropped before parsing with
  an oversized-message diagnostic, and the host remains alive
  (`oversize-message` in `scripts/e2e-host.sh`).
- [x] **PASS (automated)** — 45-call burst on one surface yields
  `rate-limited` responses (15 in the sample run) without host crash; unit test
  verifies burst/refill behavior (`rate_limit_bursts_and_refills`).
- [x] **PASS (automated)** — template name/payload bounds remain enforced in
  `execute_bridge_command` (`name <= 128 bytes`, payload `<= 256 KiB`) and whole
  page message `<= 64 KiB`.
- [x] **PASS (automated)** — malformed/oversized/invalid-param paths return
  stable error codes; bridge error bodies are mapped, not passed raw.

## 5. Template and bridge failure behavior

- [x] **PASS (automated, Core/Phase 1–2)** — malformed/unsupported/invalid
  manifests fail closed in host validation (`--check-manifest` / unit tests).
- [x] **PASS (automated, Core)** — Template event/template state size limits,
  reload reset, and error recording are covered by Core tests.
- [x] **PASS (automated)** — SSE stream drop/reconnect loop: proxy drops each
  stream; host reconnects and refreshes state while Misty stays healthy.

## 6. Crash and lifecycle isolation

- [x] **PASS (automated)** — killing `webdesk-host` removes layer surfaces while
  Misty stays alive with zero errors; restarting host recreates background and
  panel.
- [x] **PASS (automated)** — killing the WebKitWebProcess triggers view reload;
  host stays alive and panel surface remains.
- [x] **PASS (automated)** — reference panel uses static background gradients;
  nested idle host CPU measured ~2.2% (performance regression guard in Phase 3
  report).
- [x] **PASS (device)** — NixOS `programs.mistyWebdesk` session wrapper launched
  `Misty WebDesk (webdesk)` from Ly, and killing `webdesk-host` restarted it with
  background/panel restored and Misty errors 0.

## 7. Engine hardening / peripherals

- [x] **PASS (automated/unit code path)** — developer extras disabled by
  default; permission requests denied; new-window creation denied; downloads
  cancelled via the dedicated `NetworkSession::download_started` handler.
- [x] **PASS (automated)** — geolocation permission denied, script `confirm`/
  `alert` dismissed/returned without modal UI or host crash, file-chooser click
  cancelled, host logs `blocked script dialog`; file/color chooser, print, and
  notification denial handlers are installed; file URL/data top-navigation/
  encrypted media/media stream/clipboard/automatic windows disabled in settings.
- [x] **PASS (automated)** — WebKit helper processes run under the engine's
  default sandbox (`bubblewrap` observed in process tree), with no bridge token
  inherited.
- [x] **PASS (device)** — default WebKit DMA-BUF renderer on real DRM
  (`/dev/dri/renderD128`, `/dev/udmabuf`, dmabuf fds; no disable flag); real
  fcitx5 + mozc preedit/candidate/commit in overlay search (`あ`); focus return
  and Overview/Esc verified.
- [x] **PASS (device)** — 2-output hotplug **and** hot-unplug: external HDMI
  output attached produced one background + one panel per output (no
  duplicates), host created them live, `usableY=40` on both outputs,
  `DEVICE VERIFY OK (0 warnings)`; after unplugging, the removed output's
  surfaces disappeared, the remaining output kept its surfaces, and
  compositor/host pids were unchanged (`docs/phase8-report.md`).
- [x] **PASS (device)** — session lock (swaylock) **and unlock** on the WebDesk
  DRM session: `session_locked=true`/`owner=primary`/`confirmed=true` while
  locked, lock screen rendered (`grim`), then `session_locked=false`/
  `owner=none` after unlock, WebDesk surfaces restored, pids unchanged,
  `EXPECT_LOCK=1` and `EXPECT_LOCK=0` device verify OK, errors 0
  (`docs/phase8-report.md`).
- [ ] **PENDING (device)** — optional interactive peripheral checks.
- [x] **PASS (device)** — fractional scale `MISTY_SCALE=1.25` on real DRM:
  logical 1536x864, panel 1536x40 (exclusive zone 40), overlay 1536x824,
  `usableY=40`, `DEVICE VERIFY OK (0 warnings)`, screenshots confirm crisp text
  and no clipping (`docs/phase8-report.md`).

## 8. User-defined providers (Phase 4)

- [x] **PASS (automated/unit)** — manifest validation rejects duplicate/bad
  provider ids, relative file paths, missing/oversized argv, control characters,
  out-of-range intervals/timeouts, and cross-kind fields; unknown provider keys
  fail closed.
- [x] **PASS (automated)** — command providers execute argv directly without a
  shell, discard stderr, enforce timeout and 64 KiB output cap, and only expose
  stable error messages; file providers read bounded data.
- [x] **PASS (automated)** — probe surface without `providers` capability has no
  `snapshot.providers` field and gets `forbidden` for `providers.list`.
- [x] **PASS (automated)** — provider-capable surface receives `providers.list`/
  `providers.get` results for file and command providers, `not-found` for an
  unknown id, `invalid-params` for missing id, and a `state.reset` push when a
  provider refreshes.

## 9. Engine isolation & rich content (Phase 5)

- [x] **PASS (automated)** — production CSP is delivered via
  `WebKitWebView:default-content-security-policy` (header-like, applies to all
  content/navigation including `frame-ancestors 'none'`); probe `fetch` is
  refused and never reaches the test server; reference UI has no CSP errors.
- [x] **PASS (automated)** — host creates/uses dedicated WebKit profile data and
  cache directories (isolated `XDG_STATE_HOME`/`XDG_CACHE_HOME` in E2E), with
  ephemeral fallback path covered by code.
- [x] **PASS (automated)** — Canvas 2D and WebGL2 context creation + pixel
  readback (`0,255,0,255`) work inside the isolated probe surface under the
  production CSP; no p5.js/Three.js dependency added.
- [x] **PASS (automated)** — E2E/perf bridge ports avoid WebKit restricted ports
  (e.g. 4045/4190) that caused random load failures.

## 10. Window management API (Phase 9)

- [x] **PASS (unit)** — `windows.setFlags` payload validation: accepted fields
  filtered, `floating: null` clear supported, unknown/ill-typed/bad-rect fields
  rejected as `invalid-params`; `windows.move` / `windows.resize` geometry
  payload builder resolves live windows and returns `not-found` for unknown ids.
- [x] **PASS (automated E2E)** — capability `windows` allows the new methods,
  while a surface without it receives `forbidden` for `windows.setFlags`,
  `windows.move`, `windows.resize`; a windows-capable probe verifies
  `invalid-params` for unknown/ill-typed parameters and `not-found` for a
  missing window without crashing the host.
- [x] **PASS (unit/E2E)** — Template policy commands validate/sanitize
  `input.policy.set` (drag/resize button+mods, click policy) and
  `window.rules.set` (array of ≤64 known-key rules), persist them, and republish
  `inputPolicy` / `windowRules`; invalid payloads are ignored. SDK mock tests
  cover `windows.setFlags` / `move` / `resize` / `moveToWorkspace` state
  updates and rejection paths.
- [ ] **PENDING (device, optional)** — exercise the new window operations from
  the reference overlay with a live window on the real session (the API path is
  covered by unit + nested E2E).

## 11. Release checks

- [x] host unit tests (12), SDK/layout tests (5), manifest check, Core template
  check, and full nested E2E/security script pass.
- [x] `nix build .#misty-webdesk --no-link` / flake check pass; NixOS system
  closure with WebDesk session built and switched on the device.
- [x] Real DRM device validation report recorded
  (`docs/device-verification-report.md`), with 2-output/fractional documented as
  pending; `v0.1.0` tag created.
