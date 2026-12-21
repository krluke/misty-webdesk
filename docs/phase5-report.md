# Phase 5 Progress Report (Engine Isolation Hardening & Rich Content Feasibility)

> **Status: Automated Phase 5 work completed (2026-12-21)**
> Scope: resolve the Phase 3 CSP/profile limitations using WebKitGTK's
> header-like default CSP and dedicated network session, stabilize the E2E port
> selection against WebKit restricted ports, and verify optional rich content
> (Canvas 2D / WebGL2) feasibility under the production CSP.

## 1. Delivered

### Real header-equivalent CSP

- Replaced the injected `<meta http-equiv="Content-Security-Policy">` bootstrap
  hack with WebKitGTK's `WebKitWebView:default-content-security-policy`
  construct property (`WebView::builder().default_content_security_policy(...)`).
  WebKit documents it as applying "as if it were set by an HTTP header" to all
  loaded content, including navigation and `load_*` APIs, while user scripts and
  `evaluate_javascript` continue to bypass CSP as intended.
- Production policy now includes `frame-ancestors 'none'` in addition to the
  previous directives:
  `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';
  img-src 'self' data:; font-src 'self'; connect-src 'none'; media-src 'self';
  object-src 'none'; frame-src 'none'; worker-src 'none'; base-uri 'none';
  form-action 'none'; frame-ancestors 'none'`.
- Removed the CSP meta/MutationObserver injection from `host/src/bootstrap.js`;
  the bootstrap is smaller and no longer mutates page DOM before scripts run.
- E2E probe still verifies `fetch` is refused (`csp-fetch=blocked`, request
  never reaches the test server) and host logs show the CSP console refusal;
  reference panel loads without security console errors.

### Dedicated WebKit profile / data isolation

- Host now creates a `WebKitNetworkSession` with dedicated directories:
  - data: `$XDG_STATE_HOME/misty-webdesk/webkit-data` (default
    `~/.local/state/misty-webdesk/webkit-data`)
  - cache: `$XDG_CACHE_HOME/misty-webdesk/webkit-cache` (default
    `~/.cache/misty-webdesk/webkit-cache`)
  - fallback: `NetworkSession::new_ephemeral()` with a diagnostic if directories
    cannot be created.
- Every `WebView` is built with this session, and download-start cancellation is
  attached to the same session.
- E2E passes isolated `XDG_STATE_HOME` / `XDG_CACHE_HOME` to host runs, checks
  both directories exist, and checks the host reports the dedicated profile path.
- `scripts/device-verify-webdesk.sh` checks the real session has these
  directories (catching an old/unrebuilt host binary).

### Rich content (Canvas / WebGL2) feasibility

- Security probe now creates a Canvas 2D context (fills a frame) and a WebGL2
  context (clears to green and reads back pixels) inside the isolated probe
  surface under the production CSP and network policy.
- Nested E2E result: `canvas2d=ok`, `webgl=ok:WebGL 2.0`,
  `webgl-clear=0,255,0,255` on the software nested path.
- Current per-surface architecture already isolates each page in its own
  WebView/WebProcess; rich content can be placed on a dedicated surface with
  `capabilities: []` (for example a background/effect surface), loaded from
  self-hosted `/ui/webdesk/` assets only. No p5.js/Three.js dependency is added
  or vendored; such libraries remain optional user assets served by the
  Template if desired. CSP still blocks `connect-src`, external scripts, frames,
  and workers.

### E2E robustness

- Nested E2E/perf bridge ports now avoid WebKit's restricted-port list
  (`4045`, `4190`, etc.); a random hit on `4045` caused WebKit to refuse loading
  the local page and exposed the flake. E2E base range is `4500..4699`, perf is
  `4800..4899`.

## 2. Checks run

- `nix-shell host/shell.nix --run 'cargo test --quiet'`: 12 passed.
- `nix-shell host/shell.nix --run 'cargo build --quiet'`: success.
- `npm test`: 5 passed.
- `scripts/check.sh`: passed.
- `scripts/e2e-host.sh`: all checks passed (`E2E OK`), including dedicated
  profile dirs, CSP fetch block, Canvas 2D / WebGL2 readback, provider checks,
  security probes, crash/reload, and SSE reconnect.
- `nix flake check --no-build`: all checks passed.
- `nix build .#misty-webdesk --no-link`: succeeded (host `doCheck` + package).
- `scripts/perf-host.sh` (5 s, nested software path): idle CPU 1.80%, PSS
  286,957 KB, startup 1302 ms, Misty last frame 1.45 ms; animation fixture CPU
  71.20%, PSS 235,622 KB, last frame 1.37 ms (nested software variance is high;
  real DRM/GPU numbers remain a device task).

## 3. Remaining

1. Real device validation (Ly currently at login screen; no Misty session):
   rebuild/login, `scripts/device-verify-webdesk.sh`, default DMA-BUF, real
   fcitx5, 2 outputs/fractional scale, real performance, then `v0.1.0` tag.
2. Optional native D-Bus provider (command-provider wrapper works today).
3. Optional isolated WebGL rich-content surface sample (architecture already
   supports it; only a reference sample/UX would remain).
4. GPU renderer / other-compositor adapter work remains deferred unless
   measurements or user needs justify it.
