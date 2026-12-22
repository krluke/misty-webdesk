# misty-webdesk v0.1.2 Release Notes

> Released: 2026-12-22 · Tag: `v0.1.2` · License: MIT

`misty-webdesk` is a Misty-Compositor-specific, Web-driven desktop environment:
a Rust `webdesk-host` (WebKitGTK 6.0 + GTK4 + layer-shell), a reference
`webdesk` Template (panel / overview / launcher), a TypeScript/JavaScript SDK,
and Nix packaging with a `programs.mistyWebdesk` NixOS module.

## Highlights

- **Design philosophy clarified (Phase 9)**:
  - Notifications, system tray, launcher, IME, settings GUI, etc. are **not**
    WebDesk features. WebDesk provides the base for borrowed external clients
    (layer-shell / xdg-shell / XWayland / ext-workspace / `/ui/` static
    delivery / bridge / providers / manifest surfaces).
  - Compositor features (drag, resize, float, workspace moves, window rules,
    keybindings, focus, layout) are code-customizable through typed APIs and
    Template JS.
  - Target users are Linux users who code; no-code GUI editors are not a goal.
- **Window management API (host + SDK)**:
  - `windows.setFlags(id, flags)` with `floating: { x, y, w, h } | null`,
    `minimized`, `alwaysOnTop`, and `workspace`.
  - `windows.move(id, x, y)` and `windows.resize(id, w, h)` which resolve the
    window's live geometry and set a floating rect.
  - Capability-gated by `windows`, with strict parameter validation (known
    keys only, integer coordinate range ±1,000,000, sizes 1..=32,768) and
    `not-found` for unknown windows. Commands map to Misty
    `/api/window/flags`.
  - SDK TypeScript definitions (`WindowRect`, `WindowFlagsPatch`) and browser
    mock implementations; reference overlay window rows gained a `Float` /
    `Tile` sample action.
- **Template policy commands**:
  - `input.policy.set` validates drag/resize button and modifier bindings plus
    click policy, calls `Misty.setInputPolicy`, persists and publishes
    `inputPolicy`.
  - `window.rules.set` validates up to 64 declarative window rules, calls
    `Misty.setWindowRules`, persists and publishes `windowRules`.
  - Saved policy is re-applied when the Template loads.
- **Verification and CI**:
  - Host unit tests validate window payload filtering, geometry helpers, and
    `not-found` behavior; SDK mock tests cover the new commands.
  - Nested-session E2E adds a `windows-probe` surface checking capability
    denial, parameter validation, and missing-window errors.
  - GitHub Actions CI (Node SDK/template job plus Nix flake check / devShell
    SDK / host tests) runs on push; the Nix installer action uses its supported
    `extra-conf` input.

## Verified

| Check | Result |
|---|---|
| Host `cargo test` / `cargo build` | 14 passed, clean build |
| `npm run build` + `npm test` | 9 passed |
| `scripts/check.sh` | OK |
| Nested-session `scripts/e2e-host.sh` (including `windows-probe`) | PASS (`E2E OK`) |
| `nix flake check --no-build` | all checks passed |
| GitHub Actions CI (`411fef7`) | success (both jobs) |
| Real device base verification (existing DRM WebDesk session) | `DEVICE VERIFY OK (0 warning(s))` — eDP 1920x1080, fcitx5 running, errors 0 |
| Phase 8 real device matrix (previous release generation) | fractional scale 1.25, 2-output hotplug/hot-unplug, swaylock lock/unlock, host restart all PASS |

The Phase 9 window operations are covered by host unit tests and nested-session
E2E. Updating the staged NixOS closures on the reference device to v0.1.2 and
an optional interactive window float/tile check from the reference overlay
require the device's privileged switch/re-login step (see below).

## Known limitations

- Native drag/resize mechanics stay in Misty Core. Frontends select
  drag/resize bindings through Template `input.policy.set` and can set explicit
  floating geometry through `windows.setFlags` / `move` / `resize`; keybindings
  remain in `config.js` (`Misty.setKeybinds`).
- Window events (focus, drag) continue to reach the web UI as snapshot updates
  rather than fine-grained browser events.
- The reference overlay renders below the top panel exclusive zone (`y=40`).
- `misty-webdesk` targets Misty only; no other compositor adapter is shipped.

## Upgrade notes

1. Update the flake input:
   ```nix
   misty-webdesk = {
     url = "github:krluke/misty-webdesk";
     inputs.nixpkgs.follows = "nixpkgs";
   };
   ```
   and import `misty-webdesk.nixosModules.default`.
2. Enable it:
   ```nix
   programs.mistyWebdesk = {
     enable = true;
     templates = [ "webdesk" ];
   };
   ```
   `programs.misty` must be enabled as well (Core compositor + shared settings).
3. Rebuild and switch, then pick `Misty WebDesk (webdesk)` on the login screen.
4. Customize window policy from code:
   - Send `template.command` events `input.policy.set` / `window.rules.set`.
   - Grant the `windows` capability only to surfaces that should call
     `windows.setFlags` / `move` / `resize`.
5. Optional: run `scripts/device-verify-webdesk.sh` inside the session (or over
   SSH with the session user's `XDG_RUNTIME_DIR`) and verify the Template state
   contains `inputPolicy` / `windowRules`.

## Repository map

- `host/` — Rust `webdesk-host` (WebKitGTK 6.0 + GTK4 + `gtk4-layer-shell`)
- `templates/webdesk/` — reference Template (panel, overview, launcher, providers)
- `sdk/` — Web UI SDK + browser mock provider
- `nix/` — NixOS module (`programs.mistyWebdesk`) and packaging
- `scripts/` — check / nested E2E / performance / device verification
- `docs/` — protocol, manifest, security, device verification, phase reports
