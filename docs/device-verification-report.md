# Real Device Verification Report (v0.1.0 candidate)

> **Status: verified on real DRM eDP session (2026-12-21)**
> Device: `nixos-btw`, eDP-1 1920x1080 scale 1.0, Misty Core `f102438`
> (API 1.1.0), WebDesk session launched from Ly via the NixOS
> `programs.mistyWebdesk` session wrapper.

## 1. Session / compositor

- Ly login selected `Misty WebDesk (webdesk)`.
- Process tree: `misty-webdesk-session-webdesk` -> `misty-compositor --template webdesk`
  + `webdesk-host`.
- `/api/version`: `api=1`, `apiVersion=1.1.0`, `compositor=0.1.0`.
- `/api/templates`: active `webdesk`, template dir
  `/home/luke/misty-webdesk/templates/webdesk`.
- `/api/template/state`: layout columns/gap 12 with modes published.
- `/api/errors`: `count=0` throughout verification.

## 2. DRM / DMA-BUF / profile isolation

- `/api/layers`:
  - `webdesk-background`: background, `1920x1080`, all anchors
  - `webdesk-panel`: top, `1920x40`, anchors top/left/right,
    `exclusive_zone=40`
- `/api/outputs`: `misty-drm-EmbeddedDisplayPort-1` `1920x1080`, `scale=1.0`,
  `usableY=40`, `usableH=1040`.
- Host ran **without** `WEBKIT_DISABLE_DMABUF_RENDERER=1`; open fds included
  `/dev/dri/renderD128`, `/dev/udmabuf`, `/memfd:lp_dma_buf`, `/dmabuf:` —
  default WebKit DMA-BUF path active on real DRM.
- Dedicated WebKit profile dirs present:
  - `/home/luke/.local/state/misty-webdesk/webkit-data`
  - `/home/luke/.cache/misty-webdesk/webkit-cache`
- Host child process tree: WebKitWebProcess x3, WebKitNetworkProcess x1;
  bridge token absent from child environments/cmdlines; no DMA-BUF disable flag.
- `scripts/device-verify-webdesk.sh` result on the live session:
  initial run **`DEVICE VERIFY OK`** (warning: fcitx5 not yet started), then
  after starting fcitx5 a final `EXPECT_FCITX5=1` run returned
  **`DEVICE VERIFY OK (0 warning(s))`** with fcitx5 pid detected.

## 3. UI / interactions

Reference UI rendered correctly on DRM (captured via `grim`):
- Panel with brand, workspace 0..9, `Layout columns`, gap controls, active
  window, CPU/MEM/LOAD provider (e.g. `LOAD 0.16`), clock, Overview button.
- Clicking Overview (synthetic `/api/input` pointer with `forward:true`) created
  `webdesk-overlay` (`overlay`, `1920x1040`, `y=40`, keyboard `exclusive`).
- Overlay rendered Workspaces, Windows, Layout policy, Host providers
  (`loadavg` from `/proc/loadavg`), Launcher/search with system apps.
- Esc closed the overlay; `webdesk-background` and `webdesk-panel` remained and
  errors stayed 0.
- Clicking `Layout columns` cycled the Template state `columns -> grid`; reset
  via Template event after verification.
- Clicking panel workspace buttons switched workspace `0 -> 1 -> 2` and back to
  0 via `/api/state.workspace`.
- Focus release: launched `foot`, opened overlay, pressed Esc; `/api/windows`
  showed `foot` still `active=true` after overlay close. Closed foot afterwards.

## 4. Real fcitx5 + mozc Japanese input

- The WebDesk session wrapper does not auto-start fcitx5 by itself; fcitx5 was
  started inside the session with the system fcitx5-with-addons wrapper
  (real ELF allowlisted by `MISTY_IME_CLIENTS`) and `mozc` available.
- Overlay search input focused: WebKit created D-Bus input contexts visible to
  fcitx5 (`frontend:dbus`), active input method switched to `mozc`
  (`fcitx5-remote -n` = `mozc`).
- Synthetic key `a` (XKB code 38, `forward:true`) produced:
  - preedit `あ` in the search field,
  - mozc candidate popup (`あ`),
  - Enter committed `あ` into the input,
  - Esc closed the overlay after commit; `/api/errors` 0.
- fcitx5 user profile was restored to its original contents after testing.

## 5. Host crash / supervision

- Killed `webdesk-host` pid 71343 while session active.
- Session wrapper logged `restarting webdesk-host`; new host pid 77570 started;
  background/panel layer surfaces recreated after host startup, errors 0.
- Earlier nested E2E already covered WebKitWebProcess crash reload and SSE
  reconnect; real session confirms wrapper supervision.

## 6. Real performance (idle WebDesk session, 5 s sample)

- Host tree processes: 20 (including WebKit helpers/bwrap)
- Host tree PSS: 328,649 KB (RSS sum 860,324 KB; shared pages double-counted)
- Host tree CPU: **3.20%**
- Misty frames delta: 12 over 5 s; skipped delta 284
- Misty `last_frame_ms`: **0.5 ms**; `overlay_ms`: 7.49 ms

## 7. Remaining limitations / not verified

- **2-output / hotplug**: verified with an external HDMI output attached —
  both outputs got their own background/panel surfaces (no duplicates), host
  created them live without restart, `DEVICE VERIFY OK (0 warnings)`; after
  unplugging the cable the removed output's surfaces disappeared, the remaining
  output kept its surfaces, and compositor/host pids were unchanged
  (`docs/phase8-report.md`).
- **Fractional scale**: verified separately on real DRM with `MISTY_SCALE=1.25`
  (logical 1536x864, panel 1536x40, overlay 1536x824 at y=40, `usableY=40`,
  `DEVICE VERIFY OK (0 warnings)`) — see `docs/phase8-report.md`.
- fcitx5 was started manually during the initial verification session because
  the running session wrapper predated commit `070db54`. After applying the
  new generation and re-logging in, the session wrapper auto-started
  `.fcitx5-wrapped` (`misty-webdesk-session: started IME ...`), and
  `EXPECT_FCITX5=1 device-verify-webdesk.sh` returned `DEVICE VERIFY OK
  (0 warning(s))`; auto-started fcitx5+mozc preedit/commit/Esc were re-verified
  (see `docs/phase7-report.md`).
- Real-session interactive denial tests for file picker/print/new-window were
  covered by nested E2E probe; not manually re-triggered on DRM.
- WebGL/Canvas rich content was verified in nested E2E under CSP; not visually
  exercised on this DRM session.

## Latest candidate — 2026-12-29

- Read-only verification of the still-running v0.1.2 session (pre-latest-build)
  with the previous script: `DEVICE VERIFY OK (0 warning(s))` (eDP-1 1920x1080
  scale 1.0, panel/background surfaces present, host children isolated, fcitx5
  running).
- Candidate closure containing WebDesk `4824656` and Core `9607f16`
  (`feat/workspace-visibility-api`) built successfully at
  `/home/luke/misty-webdesk-nixos-lab-latest`
  (`/nix/store/ifwfdclr753n94dr1szicfjwfpfjx9w1-nixos-system-nixos-btw-26.11.20261010.6510408`).
- The updated `scripts/device-verify-webdesk.sh` correctly rejects the old
  deployed build (missing `workspaceLayouts`, native background, hidden cache).
  Final real-DRM verification of the new closure requires the user-run
  `nixos-rebuild switch` + display-manager restart described in
  `docs/device-verification.md` §8.

## 8. Verdict

Real-device validation for the primary v0.1.0 scope (DRM start, default
DMA-BUF, profile/token isolation, provider display, Overview/Esc, focus return,
layout/workspace controls, fcitx5+mozc Japanese composition, host restart
supervision, idle performance) is **PASS**. 2-output/hotplug and fractional
scale remain documented pending checks.
