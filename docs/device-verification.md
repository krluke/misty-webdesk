# Real Device Verification Procedure (Misty WebDesk)

This procedure is for the real DRM device. It is intentionally read-only except
for actions you run yourself in your session. It does **not** start or stop the
active Ly/Misty session and does not require root.

## 1. Before you start

1. Deploy/rebuild the NixOS configuration that includes
   `programs.mistyWebdesk.enable = true` (with Core's `programs.misty`), and
   reboot or log out/in as appropriate. Those commands are user-run.
2. Log into the `Misty WebDesk (webdesk)` session from Ly so the NixOS session
   wrapper starts `misty-compositor --template webdesk`, waits for the token,
   starts `webdesk-host`, and supervises it.
3. Open a terminal inside that session (or use SSH as the same user with
   `XDG_RUNTIME_DIR=/run/user/$(id -u)`).
4. Make sure the session is not using `WEBKIT_DISABLE_DMABUF_RENDERER=1`; that
   flag is only for nested winit tests. Production must use the default WebKit
   DMA-BUF renderer.

## 2. Automated read-only check

From the repository checkout on the device (or copy the script), run:

```sh
cd /home/luke/Compositor   # or the misty-webdesk checkout on the device
# If running from the misty-webdesk repository:
./scripts/device-verify-webdesk.sh

# Typical explicit invocation when running over SSH:
XDG_RUNTIME_DIR=/run/user/1000 \
  WAYLAND_DISPLAY=wayland-misty-0 \
  MISTY_BRIDGE_PORT=3939 \
  ./scripts/device-verify-webdesk.sh
```

Useful optional environment variables:

```sh
EXPECT_OUTPUTS=2          # if two outputs should be connected
EXPECT_SCALE=1.25         # check fractional scale on at least one output
EXPECT_FCITX5=1           # require fcitx5 to be running
WEBDESK_TEMPLATE=webdesk  # expected active template (default)
EXPECT_MANIFEST_FEATURES=1  # require native background + hiddenCacheMs (reference template)
```

The script requires `curl` and `python3` (no Node.js needed on the device). It
never prints the bridge token and never modifies the session. It checks:

- bridge `/api/version`, active template `webdesk`, published template layout;
- Template state publishes `workspace` and `workspaceLayouts` (per-workspace
  layout policy), and matches `/api/state.workspace`;
- active reference template manifest features (`/api/templates` item dir):
  background `engine: "native"` and overlay `hiddenCacheMs > 0`;
- `/api/outputs` usable area (`usableY > 0`, panel reservation);
- `/api/layers` has `webdesk-background` and a top `webdesk-panel` with
  `exclusive_zone=40` (one per output);
- `webdesk-host` is running, does not have `WEBKIT_DISABLE_DMABUF_RENDERER=1`,
  creates/uses the dedicated WebKit profile dirs under
  `$XDG_STATE_HOME/misty-webdesk/webkit-data` and
  `$XDG_CACHE_HOME/misty-webdesk/webkit-cache`, and has WebKitWebProcess/
  NetworkProcess children;
- the bridge token is absent from host child environments/command lines;
- optional fcitx5 and session wrapper detection.

## 3. Manual interactive checklist

Run these in the active WebDesk session:

1. **Panel / Overview**: click `Overview` in the panel; the overlay appears.
   Press `Esc` or click `Close`; overlay disappears and focus returns to the
   previously active normal window. Open it again immediately: the warm
   `hiddenCacheMs` WebView should reappear without a reload flash, and
   `host.diagnostics` should briefly report `hidden: false` after `show`.
2. **Template layout / workspace policy**: click the layout mode and +/- gap
   buttons in the panel (and in the overlay). Windows reflow;
   `/api/template/state` reflects the layout revision/state. Switch to another
   workspace, change its layout, then switch back: each workspace restores its
   own mode/gap and `workspaceLayouts` contains both entries.
3. **Workspace / windows / drag-drop**: click workspace buttons and a window row
   in the overview; workspace/window focus changes through Misty. Drag a window
   row onto a workspace tile in the overview: the window moves to that
   workspace and the toast/counts update.
4. **Native background / process count**: confirm the background is drawn by
   the native GTK/Cairo renderer (no background WebKit process). With only the
   panel and a hidden overlay visible, the host should have fewer WebKit
   content processes than with `"engine": "webkit"` background.
5. **Launcher / IME**: the WebDesk session wrapper auto-starts the configured
   `i18n.inputMethod` fcitx5 package when `programs.mistyWebdesk.autostartIme`
   is true (default). Confirm `fcitx5` / `.fcitx5-wrapped` is running after
   login; if it is not, start the system wrapper manually with the session
   environment (`WAYLAND_DISPLAY=wayland-misty-0`,
   `XDG_RUNTIME_DIR=/run/user/$(id -u)`, `GTK_IM_MODULE=fcitx`,
   `QT_IM_MODULE=fcitx`, `XMODIFIERS=@im=fcitx`, `fcitx5 -D` from
   `/run/current-system/sw/bin/fcitx5`). Focus the overlay search field, switch
   to mozc (`fcitx5-remote -s mozc`), type Japanese (composition/preedit/commit),
   and verify the candidate popup and Enter commit. Verify Esc does not leave a
   stuck keyboard grab.
6. **Host supervision**: from a terminal run `pkill -x webdesk-host`; the
   session wrapper restarts the host within a couple of seconds and the
   background/panel return. Misty windows and keybinds stay alive throughout.
7. **Multi-output / hotplug**: with a second output connected, verify panel and
   background on both outputs and no duplicate surface on the same output.
   Plug/unplug an output and re-run the script with `EXPECT_OUTPUTS=...`.
8. **Fractional scale**: set `MISTY_SCALE` (for example `1.25` or `1.5`), verify
   panel text/geometry alignment and no oversized background/overlay. Revert to
   your normal setting afterwards.
9. **Coexistence**: if you use Waybar/other layer-shell clients, verify it
   coexists with the WebDesk panel without overlapping focus grabs.
10. **Performance**: sample the real session (for example with
   `scripts/perf-host.sh` adapted/live or `top`/`ps`) for idle CPU and memory,
   and optionally trigger a full-screen animation fixture; save the numbers in
   the Phase 3 report. Expect lower animation CPU than nested software
   rendering.

## 4. Fractional scale verification (prepared variant)

A staged configuration with `MISTY_SCALE = "1.25"` is pre-built on the device at
`/home/luke/misty-webdesk-nixos-scale` (user-run switch only):

```sh
sudo nixos-rebuild switch --flake /home/luke/misty-webdesk-nixos-scale#nixos-btw
sudo systemctl restart display-manager
```

Log into `Misty WebDesk (webdesk)` again, then verify from SSH:

```sh
XDG_RUNTIME_DIR=/run/user/1000 WAYLAND_DISPLAY=wayland-misty-0 \
  EXPECT_SCALE=1.25 EXPECT_FCITX5=1 \
  bash /home/luke/misty-webdesk/scripts/device-verify-webdesk.sh
```

Checklist:

- `/api/outputs` reports `scale=1.25` and a logical size smaller than the
  physical 1920x1080 (e.g. 1536x864).
- `webdesk-panel` / `webdesk-background` layer geometry follows the scaled
  logical size; text in the panel is not oversized or clipped.
- The overlay (Overview) is positioned inside the scaled area.
- Optional: capture a screenshot with `grim` for the record.

After the check, restore the normal generation:

```sh
sudo nixos-rebuild switch --flake /home/luke/misty-webdesk-nixos#nixos-btw
sudo systemctl restart display-manager
```

## 5. Second output / physical hotplug

The verification script can wait for a second output to appear:

```sh
XDG_RUNTIME_DIR=/run/user/1000 WAYLAND_DISPLAY=wayland-misty-0 \
  WAIT_OUTPUTS=2 WAIT_TIMEOUT=180 EXPECT_OUTPUTS=2 \
  bash /home/luke/misty-webdesk/scripts/device-verify-webdesk.sh
```

Procedure: run the command above, then plug the external output (HDMI/DP).
Expected: `/api/outputs` lists both outputs, `webdesk-background` and
`webdesk-panel` exist once per output (no duplicates on the same output), and
unplugging destroys the surfaces of the removed output. This needs a physical
cable, so it cannot be completed over SSH alone.

## 6. Session lock (swaylock) verification — Core `v1.0.0` blocker

A staged configuration that allowlists the real swaylock ELF
(`MISTY_SESSION_LOCK_CLIENTS = .../swaylock-effects-1.7.0.0/bin/swaylock`) is
pre-built at `/home/luke/misty-webdesk-nixos-lock`:

```sh
sudo nixos-rebuild switch --flake /home/luke/misty-webdesk-nixos-lock#nixos-btw
sudo systemctl restart display-manager
```

Then, inside the logged-in WebDesk session (a terminal in the session, e.g. via
Super+Enter or the Overview launcher):

```sh
swaylock
```

Enter the account password to unlock. Verify over SSH (the bridge stays
reachable while locked):

```sh
XDG_RUNTIME_DIR=/run/user/1000 WAYLAND_DISPLAY=wayland-misty-0 \
  EXPECT_LOCK=1 \
  bash /home/luke/misty-webdesk/scripts/device-verify-webdesk.sh
```

Expected while locked: `session_locked=1`, `session_lock_owner=primary`, and a
lock surface on every output. After unlocking, re-run with `EXPECT_LOCK=0`.

Note: this covers the lock/unlock flow for the **WebDesk session**. The Core
`v1.0.0` checklist additionally expects the same check on the Core-only
(Standard) session and the recovery path; those remain Core-side tasks.

## 7. Configuration source of truth

The WebDesk NixOS configuration currently lives in
`/home/luke/misty-webdesk-nixos` (plus the `-scale` / `-lock` variants). Either
keep that as the source of truth for `nixos-rebuild --flake ...`, or merge it
into `/etc/nixos` so the classic `sudo nixos-rebuild switch` keeps the WebDesk
module and the shared `programs.misty.settings`.

## 8. Latest candidate closure (2026-12-29)

A candidate NixOS closure with the latest WebDesk `main` and Core
`feat/workspace-visibility-api` is prepared on the device at
`/home/luke/misty-webdesk-nixos-lab-latest` (source checkouts:
`/home/luke/misty-webdesk-main`, `/home/luke/misty-workspace-api`). The
existing lab at `/home/luke/misty-webdesk-nixos-lab` is left untouched as a
rollback source.

User-run switch (root required):

```sh
sudo nixos-rebuild switch --flake /home/luke/misty-webdesk-nixos-lab-latest#nixos-btw
sudo systemctl restart display-manager
```

Log into `Misty WebDesk (webdesk)` again, then run the updated read-only check
from the latest checkout:

```sh
XDG_RUNTIME_DIR=/run/user/1000 WAYLAND_DISPLAY=wayland-misty-0 \
  bash /home/luke/misty-webdesk-main/scripts/device-verify-webdesk.sh
```

The updated script checks the new template `workspace` / `workspaceLayouts`
state, native background engine, and overlay `hiddenCacheMs` in addition to the
existing checks. Before the switch, the previously deployed session passes the
old checks (`DEVICE VERIFY OK`) but correctly fails the new manifest/workspace
checks because it is still the older build.

## 9. What to capture if something fails

- Output of `scripts/device-verify-webdesk.sh`.
- `/api/version`, `/api/layers`, `/api/outputs`, `/api/errors` (do not include
  the token).
- `webdesk-host` diagnostics from the session journal/journalctl or terminal
  stderr; do not paste the bridge token or token file contents.
- Exact output/resolution/scale and whether the issue reproduces after
  restarting the session.
