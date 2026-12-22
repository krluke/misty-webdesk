# misty-webdesk v0.1.1 Release Notes

> Released: 2026-12-21 · Tag: `v0.1.1` · License: MIT

`misty-webdesk` is a Misty-Compositor-specific, Web-driven desktop environment:
a Rust `webdesk-host` (WebKitGTK 6.0 + GTK4 + layer-shell), a reference
`webdesk` Template (panel / overview / launcher), a TypeScript/JavaScript SDK,
and Nix packaging with a `programs.mistyWebdesk` NixOS module.

## Highlights

- **Real DRM verified**: full WebDesk session on eDP-1 1920x1080 with the default
  WebKit DMA-BUF renderer (`/dev/dri/renderD128`, `/dev/udmabuf`, dmabuf fds).
- **NixOS session integration hardened (v0.1.1)**
  - `programs.mistyWebdesk.settings` now merges over `programs.misty.settings`
    (no duplicated DRM/IME/terminal settings).
  - `templateDir` defaults to the bundled WebDesk templates instead of a Core
    template directory that may not contain `webdesk`.
  - `autostartIme` (default true) starts and supervises fcitx5-with-addons when
    `i18n.inputMethod` is configured for fcitx5.
- **User-defined providers**: manifest-declared `file` / shell-free `command`
  providers with `text` / `json` formats, bounded output, timeouts and a
  `providers` capability gate; SDK `providers.list/get/snapshot`.
- **Security baseline**: URL-parsed navigation allowlist, host method allowlist,
  capability enforcement, 64 KiB message cap, 30/s rate limit, header-like CSP
  (`connect-src 'none'`), token-free WebKit child environments, dedicated WebKit
  profile directories, dialog/permission/download/new-window denials.
- **Automated verification**: nested-session E2E + security probe suite,
  performance script (idle + full-screen animation), read-only device
  verification script (`python3` only, no Node.js required on the device).

## Verified on the reference device (eDP-1 1920x1080, scale 1.0)

| Item | Result |
|---|---|
| Ly → `Misty WebDesk (webdesk)` session | PASS |
| Core API | `api=1`, `apiVersion=1.1.0` |
| Layer surfaces | background 1920x1080, panel 1920x40 (exclusive zone 40) |
| Usable area | `usableY=40`, `usableH=1040` |
| Default WebKit DMA-BUF | PASS (`WEBKIT_DISABLE_DMABUF_RENDERER` unused) |
| Dedicated WebKit profile | `~/.local/state/misty-webdesk/webkit-data`, `~/.cache/misty-webdesk/webkit-cache` |
| Bridge token in host children | absent |
| Overview open / Esc close / focus return | PASS |
| Layout + workspace panel controls | PASS |
| fcitx5 + mozc (auto-started) preedit/candidate/commit | PASS (`あ`) |
| `webdesk-host` kill → supervisor restart | PASS |
| Idle performance | host CPU 3.20%, PSS ~329 MB, Misty `last_frame_ms` 0.5 ms |
| Misty errors during verification | 0 |

## Known limitations

- Only a single output (eDP-1) was connected on the reference device:
  2-output / physical hotplug and fractional-scale re-login checks are still
  open.
- fcitx5 must be configured through `i18n.inputMethod` (auto-start covers
  fcitx5 only; other IMEs remain manual).
- The reference overlay intentionally renders below the top panel exclusive
  zone (`y=40`).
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
4. Optional: keep a `file`/`command` provider in the manifest to feed custom
   widgets; grant the `providers` capability only to surfaces that need it.

## Repository map

- `host/` — Rust `webdesk-host` (WebKitGTK 6.0 + GTK4 + `gtk4-layer-shell`)
- `templates/webdesk/` — reference Template (panel, overview, launcher, providers)
- `sdk/` — Web UI SDK + browser mock provider
- `nix/` — NixOS module (`programs.mistyWebdesk`) and packaging
- `scripts/` — check / nested E2E / performance / device verification
- `docs/` — protocol, manifest, security, device verification, phase reports
