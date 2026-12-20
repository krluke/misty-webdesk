# WebDesk Security Model (Design)

> **Status: Design / Pre-prototype**
> This document records the trust boundaries and required checks for
> `misty-webdesk`. It complements Misty Core's `docs/security.md`.

## 1. Trust model

```text
Trusted user-owned configuration
  config.js / lib/*.js (runs in Misty V8 with compositor privileges)
        │
        ▼  registers policy, receives template events, publishes template state
Misty Compositor Core
        │  loopback bridge with token (127.0.0.1 or 0600 Unix socket)
        ▼
webdesk-host (trusted process)
        │  injected bootstrap + capability-checked RPC
        ▼
WebView page / Template Web UI (untrusted-by-default runtime content)
```

- **`config.js` / Template JS is trusted**, like any Misty config: it has the
  same privileges as the logged-in compositor process. Do not load untrusted
  Templates.
- **`webdesk-host` is trusted** and is the only party that reads and uses the
  Misty bridge token.
- **Web UI pages are less trusted**. They are user-authored code, but may contain
  bugs, third-party dependencies, or injected content. They run in the Web
  engine's sandbox and can only use the injected bootstrap.
- **The Web engine and its child processes are borrowed and potentially
  compromised.** Their crash or compromise must not give direct bridge token
  access, and a crashed engine must not take down Misty.

Out of scope for the initial threat model: a compromised OS/kernel, malicious
`config.js` (already equivalent to user code execution), and a deliberately
malicious host binary or borrowed Web engine binary that bypasses its own
sandbox and reads the host process memory.

## 2. Bridge token handling

Requirements:

- The host obtains the bridge token from `$MISTY_BRIDGE_TOKEN` or
  `$XDG_RUNTIME_DIR/misty-bridge-token` (mode `0600`). It works if the runtime
  directory is trusted; otherwise the Unix socket/token rules from Misty Core
  apply.
- The token must never appear in:
  - WebView URLs (including query strings and URL fragments)
  - HTML, JavaScript source, injected bootstrap, DOM attributes, cookies, or
    `localStorage`/`sessionStorage`
  - logs, error messages, diagnostics, or crash reports
  - manifests, environment passed to the Web engine helper processes where
    avoidable, or clipboard
- Pages must not receive cookies or headers that authenticate to Misty's bridge.
- The host uses the bridge through loopback TCP (`127.0.0.1`) or the Unix socket
  only. It must never bind a proxy to `0.0.0.0` or a LAN address.
- A compromised page cannot call the bridge by itself: the bridge still requires
  the token, and same-origin requests to `/api/*` without the token return 403.
  This is a defense-in-depth property; the host must still not expose raw HTTP.

## 3. Page origin and navigation policy

Production:

- Pages are loaded only from the active Template's `/ui/webdesk/` namespace on
  `http://127.0.0.1:$MISTY_BRIDGE_PORT` (or the local Unix/loopback equivalent
  selected by the host). No `file://`, `data:`, `javascript:`, or external
  `http(s)://` pages are allowed.
- All WebView navigation is checked against the allowed origin. Navigation to any
  other origin is cancelled and logged without loading external content.
- New-window requests, downloads, file pickers, and permission requests (camera,
  microphone, geolocation, notifications, etc.) are denied by default. Features
  that need a file picker or clipboard permission require an explicit future
  design and opt-in.
- External resources (`<script src>`, `<link href>`, `<img src>`, CSS `url()`,
  `fetch`, WebSocket) from disallowed origins are blocked. In production the
  initial goal is a page that needs no network access beyond its own origin's
  static assets.
- `page` paths in the manifest are relative and must resolve inside the allowed
  base. Absolute URLs, scheme-relative `//host`, `..` segments, and disallowed
  schemes are rejected by manifest validation. Static file serving in Misty
  already canonicalizes paths and rejects traversal.

Development mode:

- `--dev-url` must be explicit. Only loopback dev origins are allowed by default
  (`http://127.0.0.1:<port>`, `http://localhost:<port>`), unless an explicit
  developer flag adds another origin. Production/service launches never enable
  dev mode.
- Dev mode relaxes the "no network" rule only enough for Vite/dev-server assets
  and HMR WebSocket to that dev origin. Bridge token handling and host RPC
  capability checks remain identical.

Content Security Policy:

- Target production policy (once the host can deliver response headers or a
  local custom scheme): `default-src 'self'; script-src 'self'; style-src 'self'
  'unsafe-inline'` (or hashes if practical); `img-src 'self' data:`; `font-src
  'self'`; `connect-src 'none'`; `object-src 'none'`; `base-uri 'none'`;
  `frame-ancestors 'none'`.
- `connect-src 'none'` is intentional: Web UI communication goes through the
  injected bootstrap/message handler, not `fetch`/`EventSource`/WebSocket.
  Dev mode allows the dev WebSocket origin.
- If Phase 1 loads pages directly from `/ui/webdesk/` without a host-controlled
  header layer, CSP will be added as soon as a local custom scheme or response
  hook is available. Until then, the tokenless `/api` boundary, origin checks,
  navigation blocking, and capability allowlist remain mandatory. Do not treat
  CSP as a substitute for those checks.

## 4. Host RPC capability enforcement

- Every surface receives only the bootstrap and the capabilities listed in
  `webdesk.json`. The host validates the invoking surface's identity for each
  message; a surface cannot spoof another surface's id or capabilities.
- The host checks method allowlist, parameter schema, value bounds, JSON depth,
  and payload size before forwarding anything to Misty or the Template. Unknown
  methods are rejected with `forbidden`/`invalid-params`.
- Production methods never include:
  - arbitrary `spawn` / shell command execution
  - `/api/eval` or JS evaluation in the compositor
  - generic HTTP proxy or raw bridge path forwarding
  - arbitrary `window.configure` / coordinate-setting APIs
  - filesystem read/write or environment inspection
- `apps.launch` accepts only `.desktop` IDs resolved by Misty's existing
  `/api/launch` path. Raw commands are a developer-only feature, if ever added.
- `template.command` forwards a bounded `{ name, payload }` to the active Template
  via the stable Template event API. The Template must validate its own command
  payloads; host validation is not a substitute for Template policy checks.
- `surface.show/hide` may only target manifest-defined surface IDs. A surface
  without `host.surface` cannot control surfaces.
- Theme patches are passed to Misty's existing validated theme endpoint. Templates
  should reject invalid/oversized patches rather than interpolating unvalidated
  strings into CSS.
- Mutation calls are rate-limited (initial target: 30/s per surface, matching the
  bridge's intent) and return stable error codes. The UI never sees raw bridge
  error bodies.

## 5. Web engine hardening

- Use the borrowed engine's own multi-process/sandbox configuration; do not
  disable the WebKit sandbox in production.
- Do not pass `MISTY_BRIDGE_TOKEN` or unrelated compositor secrets to engine
  child processes. The host should keep the token in its own process and only
  communicate with Misty from the host process.
- Disable developer extras/inspector by default; enabling them is an explicit
  developer flag, never the default in a logged-in session.
- Give the engine a dedicated profile/data/cache directory under the user's state
  or cache directories. Do not share a browser profile with Firefox/Chromium.
- Deny downloads, new windows, permission prompts, and navigation away from the
  allowed origin by default. Log blocked actions with the surface id and URL
  without logging tokens or sensitive payloads.
- Keep WebViews separated per surface so one page's crash does not destroy all
  WebDesk surfaces. The host restarts crashed views with backoff; repeated
  crashes are reported in diagnostics.
- Treat all bridge/template payloads as untrusted for DOM insertion: UI code must
  use `textContent` for titles/app IDs and avoid `innerHTML` for external state.
  This is a UI-coding requirement even though the page is locally served.

## 6. Template and manifest trust

- Templates are user-owned files in Misty's template search roots. Misty already
  enforces owner and writability checks for `config.js` and imports. The host
  must not bypass `/ui/` traversal protections or read arbitrary files from the
  manifest.
- Template manifests declare surface capabilities. Installing a Template grants
  those capabilities to its Web UI; the user should treat a Template as
  equivalent to installing a desktop configuration. Documentation must state
  this clearly.
- If a manifest is invalid, the host fails closed: no surfaces are created and
  the error is logged. It must not fall back to a more permissive default
  capability set.
- `webdesk-host` is shared across Templates and contains no Template-specific
  secrets. Template-specific commands are defined and validated by that
  Template's `config.js`.

## 7. Failure isolation and lifecycle

- Misty Core does not depend on `webdesk-host`. If the host or Web engine exits,
  the compositor, window management, keybinds, terminal apps, and existing
  windows continue.
- In production the host is supervised by a session wrapper or user service. The
  supervisor restarts it with backoff and stops it when the compositor session
  ends. A template `config.js` convenience spawn is acceptable for development
  only; it is not the production supervision contract.
- If the bridge is unavailable, the host stays alive in `disconnected` state,
  retries with backoff, and does not expose stale state as live data without a
  bridge-status event.
- If a Template reloads, host state is reset/re-synced and `template.reloaded` is
  emitted. Template state is not treated as trusted across a reload without a
  fresh publish.
- Host logs and diagnostics must avoid tokens, raw environment dumps, and full
  template payloads by default.

## 8. Verification checklist

Automated/CI tests and manual checks before a production release:

1. **Token isolation:** search WebView DOM/JS/URLs/logs for the token value;
   verify `/api/*` requests from page JS without token return 403 and no token is
   accessible via `window`, `document`, storage, or bootstrap.
2. **Origin/navigation:** attempt `window.location`, link click, `fetch`, image,
   iframe, and new-window navigation to an external URL; all are blocked. Only
   `/ui/webdesk/` (or explicit dev origin) loads.
3. **Capability enforcement:** each surface can call only its declared method
   prefixes; spoofing another surface id or calling `spawn`/`eval`/raw HTTP
   returns `forbidden`/`invalid-params`.
4. **Parameter/size limits:** oversized JSON, deep nesting, invalid types, and
   bursts over the rate limit are rejected without host crash.
5. **Template failure:** malformed manifest, missing `config.js`, Template event
   exception, and oversized template state produce diagnostics and leave Misty
   alive.
6. **Crash isolation:** kill a Web engine child and the whole host; surface(s)
   recover with backoff and Misty windows/keybinds remain functional.
7. **Peripheral denials:** downloads, file picker, new windows, permission
   prompts, and developer inspector are denied/disabled by default.
8. **No token leakage in Nix/systemd environment:** inspect process environment
   and engine child command lines; token remains confined to the host process.
