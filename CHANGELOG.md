# Changelog

## 0.1.0 (unreleased; release tag after real device validation)

### Added

- **User-defined providers (Phase 4)**: manifest `providers` supports `file`
  (absolute path, bounded read) and shell-free `command` (argv list, timeout,
  64 KiB stdout cap) sources with `text`/`json` formats and periodic polling.
  New `providers` capability gates both `snapshot.providers` and
  `providers.list`/`providers.get`; results are read-only and errors expose
  only a stable message. SDK adds `providers.list/get/snapshot`, mock provider
  data, and the reference panel/overlay display the `loadavg` provider.
- Rust `webdesk-host` using WebKitGTK 6.0 + GTK4 + `gtk4-layer-shell`, serving
  the active Template manifest as layer-shell surfaces.
- Reference `webdesk` Template with declarative layout policy, panel, overview,
  launcher/search, layout controls, theme/motion handling, and browser mock
  preview (`npm run dev`).
- Misty WebDesk SDK + mock provider (`sdk/`) and TypeScript template build.
- Nix flake package/checks, `programs.mistyWebdesk` NixOS module, and Ly/greetd
  session wrapper with host supervision.
- Automated nested-session E2E (`scripts/e2e-host.sh`) and security probe suite
  (`tests/e2e/security/`).
- Performance measurement script (`scripts/perf-host.sh`) with idle and
  full-screen animation scenarios.
- Read-only real-device verification script (`scripts/device-verify-webdesk.sh`)
  and procedure (`docs/device-verification.md`).
- Security verification checklist (`docs/security-checklist.md`) and Phase 3
  report (`docs/phase3-report.md`).

### Changed

- Host startup waits for the bridge token/endpoint under session supervision.
- Host reconciles per-output layer surfaces on monitor hotplug.
- `windows.moveToWorkspace` is implemented via `/api/window/flags`.
- Reference background uses static gradient layers for near-zero idle cost
  (replacing the large animated CSS blur glows).
- Host diagnostics log SSE reconnects and denied operations without secrets.

### Security

- URL-parsed navigation allowlist with same-origin/path checks and repeated
  percent-decoded traversal rejection.
- Host method allowlist plus per-surface capability enforcement.
- 64 KiB page-message limit and per-surface 30/s rate limit (30 token burst).
- Production CSP meta policy injected at document start in `<head>`
  (`connect-src 'none'`, external scripts/objects/frames/workers blocked).
- `MISTY_BRIDGE_TOKEN` removed from host environment before WebKit child
  startup; `BridgeConfig` debug output redacted; engine children verified free
  of the token.
- Download-start cancelled, new-window creation denied, permission requests
  denied, developer extras disabled by default.

### Validation

- Host unit tests (8), SDK/layout tests (4), manifest/template checks.
- Full nested E2E: reference vertical slice, host and WebKitWebProcess crash
  recovery, security probes, token isolation, SSE reconnect.
- Nested performance baseline recorded (idle host tree ~2.2% CPU, ~228 MiB PSS).
- Real DRM/DMA-BUF/fcitx5/2-output validation remains pending on the device.
