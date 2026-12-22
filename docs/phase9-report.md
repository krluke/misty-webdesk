# Phase 9 Progress Report (Philosophy Update & Window Management API)

> **Status: implemented and verified (2026-12-22)**
> Scope: align the documentation and public API with the corrected design
> philosophy and make compositor window-management features (float, move,
> resize, workspace move, rules, drag/resize bindings) accessible to code-based
> customization.

## 1. Philosophy correction

Documented in README §3.0 and `docs/security.md`:

- **External clients are not WebDesk features.** Notifications, system tray,
  launchers, terminal/browser, IME, wallpaper, lock screens are borrowed from
  other repositories. WebDesk only provides the base they run on (layer-shell /
  xdg-shell / XWayland / ext-workspace / D-Bus / portal interoperability, `/ui/`
  static delivery, bridge, providers, manifest surfaces). Notification centers,
  tray UIs, and settings GUIs are explicitly out of scope.
- **Compositor features must be code-customizable.** Drag, resize, float toggle,
  workspace moves, window rules, keybindings, focus, and layout are part of the
  compositor's responsibility and are exposed through Misty Core + Template JS +
  WebDesk host/SDK so users can write code against them.
- **Target users are Linux users who code.** No-code GUI editing is not a goal;
  instead TypeScript types, API contracts, examples, docs, and tests are
  prioritized.
- Reference UI (panel/overview/launcher) is a sample, not a required product
  feature.

## 2. Delivered

### Host (`host/src/main.rs`, `host/src/manifest.rs`)

- New capability-gated (`windows`) host methods:
  - `windows.setFlags` — `{ id, floating?: {x,y,w,h}|null, minimized?,
    alwaysOnTop?, workspace?: number|null }` → Misty `POST /api/window/flags`.
  - `windows.move` — `{ id, x, y }`; reads the window's current size from
    `GET /api/windows`, then sets a floating rect at `(x,y)`.
  - `windows.resize` — `{ id, w, h }`; reads the window's current position and
    sets a floating rect with the new size.
  - All reject unknown keys/types/out-of-range values with `invalid-params`
    (coords ±1,000,000; sizes 1..=32,768; integer/boolean/workspace checks) and
    return `not-found` for windows absent from `/api/windows`. Explicit
    move/resize/float makes the window floating; `floating: null` clears it.
- Method allowlist, validation helpers (`window_flags_payload`,
  `window_move_payload`, `window_resize_payload`, `find_window_geometry`) and
  unit tests for payload filtering, invalid values, geometry resolution, and
  `not-found` behavior.
- Provider state updates now compare status/value/error rather than the polling
  timestamp, fixing a timing-flaky unit test and avoiding generation bumps for
  unchanged poll data.

### Template policy (`src/template/layout.ts`, `src/template/misty.d.ts`)

- Persisted state now also carries `inputPolicy` and `windowRules`.
- `input.policy.set` validates/merges `clickToFocus`, `raiseOnClick`,
  `blurOnBackgroundClick`, `focusNewWindows`, `dragButton`/`dragMods`,
  `resizeButton`/`resizeMods`, calls `Misty.setInputPolicy`, saves, publishes.
  Defaults match Misty Core defaults (`left` + `ctrl`+`alt` drag; `right` +
  `ctrl`+`alt` resize).
- `window.rules.set` accepts an array of ≤64 rule objects with known keys
  (`appId`, `title`, `cmd`, `floating`, `workspace`, `alwaysOnTop`, `minimized`,
  `output`, `fullscreen`, `consumeCloseKeys`), calls `Misty.setWindowRules`,
  saves, publishes. Invalid payloads leave the previous rules intact.
- Saved policy is re-applied on Template load; `publish()` exposes
  `layout`, `modes`, `inputPolicy`, and `windowRules`.

### SDK / mock / reference UI

- `sdk/misty-webdesk-sdk.js`: `windows.setFlags(id, flags)`,
  `windows.move(id, x, y)`, `windows.resize(id, w, h)`; `.d.ts` adds
  `WindowRect`, `WindowFlagsPatch`, and typed methods.
- Mock provider implements the same validation/updates against its snapshot
  (floating rect, geometry, minimized/alwaysOnTop/workspace) and notifies
  listeners; `moveToWorkspace` updates the mock window.
- Reference overlay window rows gained a `Float` / `Tile` sample button calling
  `windows.setFlags` (demonstrates frontend-driven window management).
- Unit tests: SDK mock window command behavior/rejections; Template policy
  defaults, restored state, `input.policy.set` and `window.rules.set`
  validation/publishing.

### E2E and docs

- `tests/e2e/security/windows.html` + `windows.js` + manifest surface
  `windows-probe` (`capabilities: ["windows"]`) verify invalid params
  (`invalid-params`) and missing-window (`not-found`) results; the baseline
  `probe` surface verifies `windows.setFlags`/`move`/`resize` return `forbidden`
  without the capability.
- `scripts/e2e-host.sh` runs all of the above in the nested Misty session plus
  the existing security/crash/reconnect checks.
- Updated: `docs/protocol.md` (window methods, semantics, reference template
  commands, snapshot fields), `docs/manifest.md` capability table,
  `docs/security.md`, `docs/security-checklist.md`, `host/README.md`, README,
  CHANGELOG.

## 3. Verification

- `cargo test` (host): 14 passed (`cargo build` clean).
- `npm run build` (`tsc` template + SDK sync) + `npm test`: 9 passed.
- `scripts/check.sh`: OK (syntax + manifest + tests + host manifest check).
- `scripts/e2e-host.sh` (nested Misty + real host): all PASS including the new
  `windows.*` probe (`E2E OK`).
- `nix flake check --no-build`: all checks passed.
- GitHub Actions CI (`.github/workflows/ci.yml`) runs the same SDK and host
  checks on push.

## 4. Notes / follow-up

- Native drag/resize mechanics stay in Misty Core. Users change the
  button/modifier bindings via Template `input.policy.set`; keybindings remain
  in `config.js` (`Misty.setKeybinds`). A Core primitive to *start* an
  interactive move/resize from a frontend-rendered titlebar/decoration is not
  added yet (candidate for Core API if users need Web UI-drawn window handles).
- Window state events (`drag-drop`, focus) still reach the Web UI as snapshot
  updates (`state.reset`) rather than fine-grained events; may be added later.
- Verification of the new window commands with a live window in the real DRM
  session is optional (reference UI action exists); the API path is covered by
  unit tests and nested E2E validation/missing-window checks.
