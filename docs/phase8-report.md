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

## 5. Second output / physical hotplug — PASS (plug side)

With the external output connected (HDMI-A-1) in the scale-1.25 session:

- `/api/outputs`: `misty-drm-EmbeddedDisplayPort-1` (1536x864, active) and
  `misty-drm-HDMIA-1` (1536x864, x=1536, inactive), both `scale=1.25`.
- `/api/layers`: `background=2`, `panel=2` — one background and one panel per
  output, no duplicates on the same output, `exclusive_zone=40` on both panels,
  `usableY=40` on both outputs.
- `EXPECT_OUTPUTS=2 EXPECT_SCALE=1.25 EXPECT_FCITX5=1
  scripts/device-verify-webdesk.sh` → **`DEVICE VERIFY OK (0 warning(s))`**.
- Host tree grew to 4 WebKitWebProcess (one per surface) — the host created the
  new surfaces on hotplug without restarting.
- A full-desktop `grim` capture shows the WebDesk background and panel rendered
  on both outputs.

Hot-unplug (cable removal) verification: **PASS**.

- `/api/outputs` back to a single output (`misty-drm-EmbeddedDisplayPort-1`).
- `/api/layers`: only the remaining output keeps `webdesk-background` and
  `webdesk-panel`; the removed output's surfaces are gone.
- Compositor pid (`14346`) and host pid (`14387`) unchanged — the host
  reconciled the output removal instead of restarting.
- WebKitWebProcess count dropped from 4 to 3 (the removed surface's content
  process was reclaimed).
- `/api/errors` 0; `EXPECT_OUTPUTS=1 EXPECT_SCALE=1.25 EXPECT_FCITX5=1
  scripts/device-verify-webdesk.sh` → **`DEVICE VERIFY OK (0 warning(s))`**.

## 6. Session lock (swaylock) on real DRM — lock side PASS

Switched to the `-lock` generation (`MISTY_SESSION_LOCK_CLIENTS` = swaylock
ELF), logged into WebDesk and ran `swaylock` from a session terminal:

- `/api/stats/frame`: `session_locked=true`, `session_lock_confirmed=true`,
  `session_lock_owner=primary`, `session_lock_fallback_outputs=0`,
  `session_lock_recovery_available=false` (fail-closed recovery, as expected
  without a recovery allowlist).
- `EXPECT_LOCK=1 EXPECT_SCALE=1.0 EXPECT_FCITX5=1
  scripts/device-verify-webdesk.sh` → **`DEVICE VERIFY OK (0 warning(s))`**.
- `grim` captures the swaylock-effects screen: blurred desktop, clock
  (`21:42 Mon, December 21`) and ring on the DRM output; `/api/errors` 0.
- The compositor stayed alive with the same session wrapper and fcitx5; host
  and WebKit processes remained unchanged.

## 6.1 Unlock side — PASS

After entering the account password at the swaylock screen:

- `/api/stats/frame`: `session_locked=false`, `session_lock_owner=none`,
  `session_lock_confirmed=false`, `session_lock_recovery_available=false`.
- `/api/layers`: `webdesk-background` and `webdesk-panel` present again on the
  eDP output (`1920x1080` / `1920x40`, `exclusive_zone=40`),
  `usableY=40`.
- swaylock process gone; compositor (16199), host (16240) and fcitx5 (16239)
  pids unchanged — no session or host restart on lock/unlock.
- `/api/errors` 0; `EXPECT_LOCK=0 EXPECT_SCALE=1.0 EXPECT_FCITX5=1
  scripts/device-verify-webdesk.sh` → **`DEVICE VERIFY OK (0 warning(s))`**.

## 7. Remaining steps

1. **Restore the normal generation** (optional; both `-scale` and `-lock`
   variants are staged flakes with the same packages):
   `sudo nixos-rebuild switch --flake /home/luke/misty-webdesk-nixos#nixos-btw`
   and `sudo systemctl restart display-manager`.
2. **Config source of truth** — keep `/home/luke/misty-webdesk-nixos` as the
   source of truth or merge it into `/etc/nixos` (diff is small: a 6-line
   `programs.mistyWebdesk` block and the `misty-webdesk` flake input/module).
3. **Core `v1.0.0` scope note** — the WebDesk session lock/unlock flow is
   verified end-to-end. The Core checklist additionally expects the same on the
   Core-only (Standard) session and the recovery flow (`-lock` here is the
   WebDesk session; a Standard-session lock variant can be staged the same way
   if Core wants that evidence before tagging `v1.0.0`).

Full commands are documented in `docs/device-verification.md` (§4–§7).

## 5. Notes

- The swaylock allowlist points at the real ELF
  (`/nix/store/1kkjijzp05zfm2kiqd5k7vai0rds2sw8-swaylock-effects-1.7.0.0/bin/swaylock`)
  because Misty matches `/proc/<pid>/exe`; the home-manager wrapper is a
  shell shim and must not be listed directly.
- The lock test covers the WebDesk session. Core `v1.0.0` additionally wants the
  same flow on the Core-only (Standard) session and the recovery path.
