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
```

The script requires `curl` and `python3` (no Node.js needed on the device). It
never prints the bridge token and never modifies the session. It checks:

- bridge `/api/version`, active template `webdesk`, published template layout;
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
   previously active normal window.
2. **Template layout**: click the layout mode and +/- gap buttons in the panel
   (and in the overlay). Windows reflow; `/api/template/state` reflects the
   layout revision/state.
3. **Workspace / windows**: click workspace buttons and a window row in the
   overview; workspace/window focus changes through Misty.
4. **Launcher / IME**: the WebDesk session wrapper auto-starts the configured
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
5. **Host supervision**: from a terminal run `pkill -x webdesk-host`; the
   session wrapper restarts the host within a couple of seconds and the
   background/panel return. Misty windows and keybinds stay alive throughout.
6. **Multi-output / hotplug**: with a second output connected, verify panel and
   background on both outputs and no duplicate surface on the same output.
   Plug/unplug an output and re-run the script with `EXPECT_OUTPUTS=...`.
7. **Fractional scale**: set `MISTY_SCALE` (for example `1.25` or `1.5`), verify
   panel text/geometry alignment and no oversized background/overlay. Revert to
   your normal setting afterwards.
8. **Coexistence**: if you use Waybar/other layer-shell clients, verify it
   coexists with the WebDesk panel without overlapping focus grabs.
9. **Performance**: sample the real session (for example with
   `scripts/perf-host.sh` adapted/live or `top`/`ps`) for idle CPU and memory,
   and optionally trigger a full-screen animation fixture; save the numbers in
   the Phase 3 report. Expect lower animation CPU than nested software
   rendering.

## 4. What to capture if something fails

- Output of `scripts/device-verify-webdesk.sh`.
- `/api/version`, `/api/layers`, `/api/outputs`, `/api/errors` (do not include
  the token).
- `webdesk-host` diagnostics from the session journal/journalctl or terminal
  stderr; do not paste the bridge token or token file contents.
- Exact output/resolution/scale and whether the issue reproduces after
  restarting the session.
