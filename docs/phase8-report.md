# Phase 8 Progress Report (Device Matrix: Scale / Multi-Output / Session Lock)

> **Status: tooling + staged device generations prepared; DRM runs need the
> user (2026-12-21)**

Scope: close the remaining real-device verification items of the WebDesk
release matrix — fractional scale, second output / physical hotplug, and the
swaylock session-lock flow (which is also Core `v1.0.0`'s last open P0).

## 1. Prepared on the device (user-run switch only)

| Variant | Path | Change | Purpose |
|---|---|---|---|
| normal | `/home/luke/misty-webdesk-nixos` | — | current verified generation |
| scale | `/home/luke/misty-webdesk-nixos-scale` | `MISTY_SCALE = "1.25"` | fractional scale re-login check |
| lock | `/home/luke/misty-webdesk-nixos-lock` | `MISTY_SESSION_LOCK_CLIENTS = <swaylock-effects ELF>` | session-lock allowlist |

All three system closures are already built on the device, so switching only
needs `sudo nixos-rebuild switch` + `sudo systemctl restart display-manager`
(no rebuild time).

## 2. Verification tooling

`scripts/device-verify-webdesk.sh` gained:

- `WAIT_OUTPUTS=N` / `WAIT_TIMEOUT=S`: wait for a hotplugged output before the
  checks (used for the second-output/hotplug test).
- `EXPECT_LOCK=1|0`: assert the compositor's `session_locked` state and report
  `session_lock_owner` (used for the swaylock test).
- `EXPECT_SCALE=1.25`: assert the reported output scale (already present, now
  used by the scale variant).

## 3. Pre-validation done without user interaction

Fractional scale was exercised inside the live DRM session with a nested
`MISTY_BACKEND=winit` Misty (`MISTY_SCALE=1.25`) plus the real `webdesk-host`:

- `/api/outputs`: `scale=1.25`, logical size `1524x820`
- `/api/layers`: `webdesk-background 1523x819`, `webdesk-panel 1523x40`,
  `exclusive_zone=40`
- `/api/outputs.usableY=40`, `/api/errors.count=0`

So the WebDesk host already follows fractional-scale logical geometry (panel and
background sized to the scaled output, exclusive zone intact).

## 4. Fractional scale on real DRM — PASS

After switching to the `-scale` generation and logging into WebDesk again:

- compositor env: `MISTY_SCALE=1.25`, `MISTY_DRM_DEVICE=/dev/dri/card1`,
  `MISTY_TEMPLATE_DIR=<webdesk package templates>`.
- `/api/outputs`: `1536x864`, `scale=1.25`, `usableY=40`, `usableH=824`.
- `/api/layers`: `webdesk-background 1536x864`, `webdesk-panel 1536x40`
  (`exclusive_zone=40`), overlay `1536x824` at `y=40`.
- `EXPECT_SCALE=1.25 EXPECT_FCITX5=1 scripts/device-verify-webdesk.sh` →
  **`DEVICE VERIFY OK (0 warning(s))`**.
- `grim` screenshots of the panel and the Overview overlay at 1.25 scale show
  crisp text, no clipping, and the overlay stays inside the scaled area.

## 5. Remaining user-assisted steps

1. **Second output / hotplug** — plug the external display while
   `WAIT_OUTPUTS=2 WAIT_TIMEOUT=180 EXPECT_OUTPUTS=2` is running.
2. **Session lock (swaylock)** — switch to the `-lock` generation, run
   `swaylock` inside the session, unlock with the account password; the agent
   verifies `session_locked=1` while locked and `0` after unlocking.
3. **Restore the normal generation** (scale 1.0) after the scale check:
   `sudo nixos-rebuild switch --flake /home/luke/misty-webdesk-nixos#nixos-btw`
   and `sudo systemctl restart display-manager`.
4. **Config source of truth** — keep `/home/luke/misty-webdesk-nixos` as the
   source of truth or merge it into `/etc/nixos`.

Full commands are documented in `docs/device-verification.md` (§4–§7).

## 5. Notes

- The swaylock allowlist points at the real ELF
  (`/nix/store/1kkjijzp05zfm2kiqd5k7vai0rds2sw8-swaylock-effects-1.7.0.0/bin/swaylock`)
  because Misty matches `/proc/<pid>/exe`; the home-manager wrapper is a
  shell shim and must not be listed directly.
- The lock test covers the WebDesk session. Core `v1.0.0` additionally wants the
  same flow on the Core-only (Standard) session and the recovery path.
