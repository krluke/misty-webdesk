# WebDesk Security Model

> **Status: Prototype baseline implemented (Phase 3)**
> This document records the trust boundaries and required checks for
> `misty-webdesk`. It complements Misty Core's `docs/security.md`. Automated
> verification evidence is tracked in
> [`docs/security-checklist.md`](security-checklist.md).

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

- Current production policy is delivered through WebKitGTK's
  `WebKitWebView:default-content-security-policy` construct property (Phase 5),
  which WebKit applies as if it were an HTTP header to all loaded content,
  including subsequent navigation/`load_*` calls, while user scripts and
  `evaluate_javascript` bypass CSP by design:
  `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';
  img-src 'self' data:; font-src 'self'; connect-src 'none'; media-src 'self';
  object-src 'none'; frame-src 'none'; worker-src 'none'; base-uri 'none';
  form-action 'none'; frame-ancestors 'none'`.
- Earlier Phase 3 injected a `<meta>` CSP via bootstrap; Phase 5 replaced it
  with the header-equivalent property and removed the DOM injection.
  `report-uri` remains a future possibility if reporting is needed.
- `connect-src 'none'` is intentional: Web UI communication goes through the
  injected bootstrap/message handler, not `fetch`/`EventSource`/WebSocket.
  The nested E2E probe verifies that `fetch` is refused and never reaches the
  origin. Dev mode (browser mock preview) does not use the host bootstrap and
  is not subject to this production policy.
- The tokenless `/api` boundary, origin checks, navigation blocking, capability
  allowlist, and injected-bootstrap-only RPC remain mandatory. Do not treat CSP
  as a substitute for those checks.
- Pages should keep scripts external (the reference UI does). Self-hosted
  Canvas/WebGL rich content is verified feasible on a dedicated low-capability
  surface; see `docs/rich-content.md`.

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
  - generic `POST /api/configure` / arbitrary compositor configuration APIs
  - filesystem read/write or environment inspection
- **Window management commands** (`windows.focus`, `close`, `moveToWorkspace`,
  `setFlags`, `move`, `resize`) are capability-gated (`windows`), strictly
  validated (allowed keys only; integer coordinates within ±1,000,000; sizes
  1..=32,768; booleans/workspaces typed), and require the window to exist for
  `setFlags`/`move`/`resize` (`not-found` otherwise). They map to Misty's
  validated `/api/focus`, `/api/close` and `/api/window/flags` endpoints.
  Layout, window rules, input policy (drag/resize bindings), and keybinds are
  Template policy: the Web UI changes them only through `template.command`
  handled and sanitized by the Template's `config.js` (e.g. `Misty.setWindowRules`,
  `Misty.setInputPolicy`, `Misty.setKeybinds`). Dragging/resizing mechanics stay
  in Misty Core; the Template configures bindings rather than injecting input.
- `apps.launch` accepts only `.desktop` IDs resolved by Misty's existing
  `/api/launch` path. Raw commands are a developer-only feature, if ever added.
- **User-defined providers** (`providers` array in the manifest) are trusted
  user configuration, like `config.js`. A `command` provider runs its fixed argv
  directly without a shell, with a manifest-bounded timeout and 64 KiB stdout
  cap; stderr is discarded. A `file` provider reads a manifest-declared absolute
  path up to 64 KiB per poll. Pages cannot choose commands, argv, paths, or
  intervals: only surfaces with the `providers` capability receive
  `snapshot.providers` and may call `providers.list`/`providers.get`. Provider
  errors expose only a stable message (never raw stderr), and results are
  read-only. Native D-Bus providers remain future work; users may run a helper
  such as `busctl`/`gdbus` through a command provider if they accept that trust.
- `template.command` forwards a bounded `{ name, payload }` to the active Template
  via the stable Template event API. The Template must validate its own command
  payloads; host validation is not a substitute for Template policy checks.
- `surface.show/hide/setKeyboard/setInput` may only target manifest-defined
  surface IDs. A surface without `host.surface` cannot control surfaces.
- Theme patches are passed to Misty's existing validated theme endpoint. Templates
  should reject invalid/oversized patches rather than interpolating unvalidated
  strings into CSS.
- All invocations are rate-limited per surface by a 30-token bucket refilled at
  30/s (implemented in Phase 3); bursts return `rate-limited` and do not reach
  the bridge. Pages message JSON is capped at 64 KiB before parsing; template
  names/payloads retain their 128-byte / 256-KiB bounds. The UI never sees raw
  bridge error bodies.

## 5. Web engine hardening

- Use the borrowed engine's own multi-process/sandbox configuration; do not
  disable the WebKit sandbox in production.
- Do not pass `MISTY_BRIDGE_TOKEN` or unrelated compositor secrets to engine
  child processes. The host removes `MISTY_BRIDGE_TOKEN` from its environment
  after loading `BridgeConfig` and before GTK/WebKit starts, and its `Debug`
  output redacts the token. The host keeps the token in its own memory/process
  and only communicates with Misty from the host process.
- Disable developer extras/inspector by default; enabling them is an explicit
  developer flag, never the default in a logged-in session.
- Give the engine a dedicated profile/data/cache directory under the user's state
  or cache directories. Do not share a browser profile with Firefox/Chromium.
  Implemented in Phase 5: the host creates a `WebKitNetworkSession` with
  `$XDG_STATE_HOME/misty-webdesk/webkit-data` and
  `$XDG_CACHE_HOME/misty-webdesk/webkit-cache` (falling back to an ephemeral
  session with a diagnostic if directories cannot be created).
- Deny downloads, new windows, permission prompts, script dialogs, file/color
  choosers, printing, notifications, and navigation away from the allowed
  origin by default. Downloads are cancelled via the dedicated
  `NetworkSession::download_started` handler; script dialogs are asynchronously
  closed with confirm=false/prompt=""; file/color chooser requests are cancelled;
  print returns TRUE to cancel; notifications are closed and rejected.
  Settings disable file-URL access, data-URL top navigation, encrypted media,
  media streams, clipboard JS access, and automatic windows. Log blocked actions
  with the surface id and URL without logging tokens or sensitive payloads.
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
  manifest. Exception: an explicitly declared `file` provider path is read by
  the trusted host as configured by the user; do not install untrusted
  Templates.
- Template manifests declare surface capabilities and optional providers.
  Installing a Template grants those capabilities to its Web UI and authorizes
  any declared provider commands/paths; the user should treat a Template as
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

Automated/CI tests and manual checks before a production release (current
pass/fail evidence is tracked in [`docs/security-checklist.md`](security-checklist.md)):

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
