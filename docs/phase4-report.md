# Phase 4 Progress Report (User-Defined Providers)

> **Status: Automated Phase 4 work completed (2026-12-21)**
> Scope: manifest-declared read-only host providers (`file` / `command`,
> `text` / `json`), capability-gated snapshots/RPC, SDK + mock + reference UI
> integration, and nested E2E coverage.

## 1. Delivered

### Manifest schema (`host/src/manifest.rs`)

- Added optional top-level `providers` array (version 1 additive extension).
  Each entry is strict (`deny_unknown_fields`):
  - `id`: unique `[a-z0-9][a-z0-9_-]*`, max 32 bytes.
  - `kind`: `file` or `command`.
  - `format`: `text` (default) or `json`.
  - `intervalMs`: default 5000, range `1000..3600000`.
  - `timeoutMs`: default 2000, range `100..30000` (command providers).
  - `file`: absolute `path`, max 4096 bytes, no control characters/NUL.
  - `command`: non-empty argv (`1..32` items, each ≤ 2048 bytes, total ≤ 8192
    bytes, no control characters/NUL). Executed directly with no shell.
- New capability `providers`; unknown capabilities still fail closed.

### Host collection and capability gating (`host/src/main.rs`)

- `ProviderStore` keeps per-provider entries in a shared map and monotonic
  generation counter:
  ```json
  {"id":"loadavg","kind":"file","format":"text","intervalMs":5000,
   "status":"ok","value":"0.12 0.20 ...","error":null,"updatedAtMs":...}
  ```
- One poller thread per provider, independent intervals; no bridge/token access.
- File reads and command stdout are capped at 64 KiB; command timeout kills the
  child and reaps it; stdout is read on a helper thread to avoid pipe deadlocks;
  stderr is discarded; errors never expose raw stderr or command output.
- Only surfaces with the `providers` capability receive `snapshot.providers`
  (initial snapshot, `state.reset` pushes, `state.snapshot`). New allowlisted
  host methods:
  - `providers.list` (`providers` capability) → `ProviderEntry[]`
  - `providers.get` (`{id}`) → `ProviderEntry` / `not-found` / `invalid-params`
- Provider updates bump a separate generation and trigger `state.reset` pushes
  to initialized capable views; errors log only on state change.

### SDK / mock / reference template

- `sdk/misty-webdesk-sdk.js` + `.d.ts`:
  - `providers.list()`, `providers.get(id)`, `providers.snapshot()`
  - `ProviderEntry` typings and optional `InitialSnapshot.providers`
  - mock provider includes a `loadavg` entry and enforces unknown-id errors
- Reference `webdesk` manifest declares a safe file provider:
  `loadavg` reading `/proc/loadavg` (text, 5 s) and grants `providers` to panel
  and overlay.
- Panel displays `LOAD <first loadavg token>` with full value in tooltip.
- Overlay includes a `Host providers` card showing id, value/error/pending, and
  kind/format for each provider; text is inserted with `textContent` only.
- `scripts/check.sh` includes syntax checks for provider probe fixtures; SDK
  tests now cover provider list/get/snapshot (5 Node tests).

### Automated verification (`scripts/e2e-host.sh`)

Security fixture manifest declares:

- `test-file` (file provider, `/proc/loadavg`, text, 1 s)
- `test-echo` (command provider, `printf '{"answer":42}'`, json, 1 s)

The probe surface (no capabilities) verifies `providers` is absent from its
snapshot and `providers.list` returns `forbidden`. The provider probe surface
(with `providers`) verifies:

- file provider reaches `status=ok` with a non-empty load value;
- command provider returns JSON `{"answer":42}`;
- `providers.list` returns both entries;
- unknown id returns `not-found`, missing id returns `invalid-params`;
- a `state.reset` push contains providers when a provider refreshes.

All nested E2E checks pass (`E2E OK`), including existing Phase 3 security,
crash/reconnect, and reference UI CSP checks.

### Performance re-check

Reference manifest now polls `/proc/loadavg` every 5 s and pushes provider state
updates. Nested perf re-run (5 s sample, software nested winit):

- idle: startup 1318 ms, host tree PSS 254,255 KB, CPU 3.00%, Misty frames delta
  11, last frame 1.42 ms;
- full-screen CSS animation fixture: CPU 53.40%, Misty frames delta 131, last
  frame 0.79 ms.

The provider polling overhead stays within noise of the Phase 3 idle baseline
(2.2–3.0% depending on sample); no busy loop was introduced.

## 2. Checks run

- `nix-shell host/shell.nix --run 'cargo test --quiet'`: 12 passed.
- `npm test`: 5 passed.
- `nix-shell host/shell.nix --run 'cargo build --quiet'`: success.
- `scripts/check.sh`: SDK/layout/manifest checks passed; manifest check reports
  `3 surface(s) and 1 provider(s): ... providers=[loadavg]`.
- `scripts/e2e-host.sh`: all checks passed (`E2E OK`).
- `scripts/perf-host.sh`: completed idle + animation scenarios (numbers above).
- `nix flake check --no-build`: all checks passed.
- `nix build .#misty-webdesk --no-link`: succeeded (host build with `doCheck`
  and package assembly).

## 3. Security notes

- Providers are trusted manifest configuration, equivalent to installing the
  Template (`config.js`); pages cannot create providers or choose commands/paths.
- Command providers use `Command::new(argv[0]).args(...)` directly, never a
  shell; stderr is discarded, output is limited, and timeouts kill/reap.
- Capability `providers` gates both the `snapshot.providers` field and RPCs, so
  a background surface with no capabilities cannot read provider data.
- Native D-Bus providers are not built in yet; a user can wrap `busctl`/`gdbus`
  via a command provider, or implement native D-Bus later.

## 4. Remaining / next

1. Real device validation remains blocked until the user logs into a Misty
   session (Ly currently shows the login screen only):
   `scripts/device-verify-webdesk.sh`, DMA-BUF, fcitx5, 2 outputs, fractional
   scale, real performance numbers, then `v0.1.0` tag.
2. Optional isolated Canvas/WebGL rich view feasibility check.
3. Native D-Bus provider design (only if command-provider wrappers are
   insufficient in practice).
4. Other compositor adapters / GPU renderer work remain deliberately deferred
   until demonstrated necessary.
