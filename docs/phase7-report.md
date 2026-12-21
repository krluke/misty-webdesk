# Phase 7 Progress Report (NixOS Integration Hardening)

> **Status: module fixes implemented, built, and live-verified (2026-12-21)**
> Scope: fix WebDesk session integration issues found during real-device
> verification: settings inheritance, template directory fallback, and fcitx5
> auto-start/supervision.

## 1. Fixes

### Settings inheritance

- `programs.mistyWebdesk.settings` now merges over `programs.misty.settings`
  (`coreSettings // cfg.settings`), with WebDesk-specific values winning.
- `MISTY_TEMPLATE_DIR` is always controlled by the WebDesk module.
- Device config no longer needs to duplicate `MISTY_DRM_DEVICE`,
  `MISTY_IME_CLIENTS`, `MISTY_TERMINAL`, etc. in both modules.

### Template directory fallback

- `programs.mistyWebdesk.templateDir` default changed from
  `programs.misty.templateDir` to `null`.
- When null, the session uses the WebDesk package's bundled templates
  (`share/misty-webdesk/templates`). This avoids the previous failure mode
  where a Core template directory containing only `standard`/`atlas` was used
  and `webdesk` could not be found.

### fcitx5 auto-start and supervision

- New `programs.mistyWebdesk.autostartIme` option (default `true`).
- When `i18n.inputMethod.enable = true` and `i18n.inputMethod.type = "fcitx5"`,
  the session wrapper starts `config.i18n.inputMethod.package/bin/fcitx5`
  (the `fcitx5-with-addons` wrapper) after the Misty bridge is ready and before
  launching `webdesk-host`.
- It runs with `-D` attached to the wrapper, is cleaned up on session exit, and
  is restarted if it exits while the compositor is alive.
- Non-fcitx5 IME types are ignored (manual/external setup remains possible).

## 2. Verification

- `nix flake check --no-build`: passed after module changes.
- Device NixOS system closure built as user (`nix build
  .#nixosConfigurations.nixos-btw.config.system.build.toplevel --no-link`);
  generated session script verified to contain:
  - inherited `MISTY_DRM_DEVICE=/dev/dri/card1`, `MISTY_IME_CLIENTS=<fcitx5 ELF>`,
    `MISTY_TERMINAL`, `MISTY_SUPER`, etc.
  - `MISTY_TEMPLATE_DIR=/nix/store/...-misty-webdesk-0.1.0/share/misty-webdesk/templates`
  - `IME_BIN=/nix/store/...-fcitx5-with-addons-5.1.23/bin/fcitx5`
  - `start_ime`/`restarting IME` supervision logic.
- Device staged config simplified to:
  ```nix
  programs.mistyWebdesk = {
    enable = true;
    templates = [ "webdesk" ];
  };
  ```
- After the user applied the new generation and logged into `Misty WebDesk
  (webdesk)` again:
  - session launcher `/nix/store/s3d8mn...-misty-webdesk-session-webdesk`
    launched compositor + `.fcitx5-wrapped` (pid 99727) + `webdesk-host`
    (pid 99728);
  - journal recorded `misty-webdesk-session: started IME .../fcitx5 (pid 99727)`;
  - `MISTY_TEMPLATE_DIR` resolved to
    `/nix/store/8zi6vv...-misty-webdesk-0.1.0/share/misty-webdesk/templates`;
  - inherited Core settings (`MISTY_DRM_DEVICE=/dev/dri/card1`,
    `MISTY_IME_CLIENTS=<fcitx5 ELF>`, `MISTY_TERMINAL`, ...) were active in
    the session;
  - `EXPECT_FCITX5=1 scripts/device-verify-webdesk.sh` returned
    **`DEVICE VERIFY OK (0 warning(s))`**;
  - auto-started fcitx5 + mozc accepted synthetic `a`, showed preedit `あ`,
    committed with Enter, and Esc closed the overlay with errors 0.

## 3. Follow-up

1. `v0.1.1` tag created on top of the verified fixes (`v0.1.0` remains
   immutable at its original commit).
2. Remaining device checks: 2-output/hotplug, fractional scale, Waybar
   coexistence, optional interactive peripheral tests.
3. Keep `/home/luke/misty-webdesk-nixos` as the source of truth or copy it to
   `/etc/nixos` so future rebuilds retain the WebDesk module settings.
