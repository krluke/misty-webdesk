# WebDesk Host Protocol

> **Status: Prototype / Phase 9 implemented and device-verified**
> This document defines the contract between `misty-webdesk`'s host process, the
> injected web bootstrap, the TypeScript SDK, and the Misty bridge. Names and
> payload shapes marked "provisional" may change before the first release.

## 1. Scope

The protocol connects three parties:

```text
Web UI (HTML/CSS/TS in WebView)
        │  injected bootstrap, no bridge token
        ▼
webdesk-host (trusted local process, owns bridge token)
        │  Misty bridge HTTP + SSE
        ▼
Misty Compositor (core)
```

Misty bridge and Template control channel facts:

- The host talks to Misty through the authenticated HTTP bridge
  (`127.0.0.1:$MISTY_BRIDGE_PORT`, default `3939`, or the Unix socket).
- The web page never receives the bridge token. It only sees the host bootstrap.
- Template-specific commands are forwarded to the active Template through
  `POST /api/template/event` (planned stable core API).
- Template state is published with `Misty.publishTemplateState(...)` and observed
  through `GET /api/template/state` and SSE `template-state` / `template-reloaded`.

## 2. Bootstrap injection

At document start, the host injects a bootstrap script into every WebView. The
bootstrap defines a single global:

```ts
interface WebdeskBootstrap {
  readonly version: 1;
  readonly surface: SurfaceInfo;
  invoke<T = unknown>(method: string, params?: unknown): Promise<T>;
  on(event: string, cb: (payload: unknown) => void): () => void;
  readonly ready: Promise<InitialSnapshot>;
}

interface SurfaceInfo {
  id: string;          // surface id from webdesk.json
  output: string | null; // Wayland output name; null only in dev preview
  layer: "background" | "bottom" | "top" | "overlay";
  width: number;       // logical px
  height: number;
  scale: number;       // preferred scale of the output
  visible: boolean;
}
```

Rules:

- `invoke` returns a Promise and never rejects with a raw bridge response. Errors
  use the stable shape `{ code, message }`.
- `on` registers a listener for host events. Events may be queued by the
  bootstrap until `ready` resolves, then flushed in order.
- `ready` resolves after the initial snapshot has been installed. The SDK should
  subscribe to events before relying on the first mutation.
- The transport is engine-specific (for example WebKit script message handlers),
  but the bootstrap API is engine-neutral.
- The bootstrap must not expose the bridge token, raw HTTP access, arbitrary
  window/WebView objects, or a generic `eval`.

## 3. Initial snapshot and state model

The host keeps a normalized view of Misty state and exposes immutable snapshots.
The initial snapshot is the same shape returned by `invoke("state.snapshot")`:

```ts
interface InitialSnapshot {
  protocolVersion: 1;
  compositor: {
    api: "1";
    apiVersion: string;
    compositor: string;
  };
  activeTemplate: {
    name: string | null;
    dir: string | null;
  };
  windows: WindowInfo[];
  outputs: OutputInfo[];
  workspaces: WorkspaceState;
  theme: unknown;          // Misty /api/theme shape
  motion: MotionTokens;
  template: TemplateStateEnvelope;
  apps: AppInfo[];
  providers?: Record<string, ProviderEntry>; // omitted without "providers" capability
  host: HostInfo;
}

interface ProviderEntry {
  id: string;
  kind: "file" | "command";
  format: "json" | "text";
  intervalMs: number;
  status: "pending" | "ok" | "error";
  value: unknown;       // null until ok (or after an error)
  error: string | null; // stable message, never raw stderr
  updatedAtMs: number | null;
}

interface WorkspaceState {
  indices: number[];       // ext-workspace-v1 fixed indices, typically 0..9
  active: number;
  used: number[];
}

// WindowInfo mirrors Misty's /api/windows entry (additive fields allowed):
//   id, x, y, w, h, active, title, appId, pid, cmd, x11, maximized, fullscreen,
//   hidden, output, hovered, minimized, alwaysOnTop, workspace (number|null),
//   floating ({ x, y, w, h } | null)
// `floating` is the native WM rect; tiled windows report null.
interface WindowInfo {
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
  active: boolean;
  title: string;
  appId: string;
  output: string;
  minimized: boolean;
  alwaysOnTop: boolean;
  workspace: number | null;
  floating: { x: number; y: number; w: number; h: number } | null;
  [key: string]: unknown;
}

interface TemplateStateEnvelope {
  template: string | null;
  revision: number;
  state: unknown | null;   // template-defined JSON; null before first publish
}

interface MotionTokens {
  reducedMotion: boolean;
  animationsEnabled: boolean;
  durationMs: number | null;
  easing: string | null;
}

interface HostInfo {
  version: string;
  surfaceId: string;
  bridge: "connected" | "reconnecting" | "disconnected";
  engine: "webkitgtk" | "wpe" | "mock";
}
```

`WindowInfo`, `OutputInfo`, and `AppInfo` mirror the Misty bridge fields and may
gain additive fields. Clients must ignore unknown fields.

### 3.1 Events

Host events use the same names as the SDK subscriptions:

| Event | Payload | Source |
|---|---|---|
| `state.reset` | `InitialSnapshot` | bridge reconnect, full resync, or a changed state section |
| `stats.reset` | `{ cpu: unknown; memory: unknown }` | lightweight host polling update (does not trigger a full snapshot) |
| `state.changed` | `{ appliedSeq: number; domains: string[] }` | core `state-changed` SSE (planned) or host fallback polling |
| `providers.reset` | `Record<string, ProviderEntry>` | host provider polling changed (only surfaces with `providers`) |
| `surface.visibility` | `{ visible: boolean }` | surface shown or hidden (including cached hidden views) |
| `windows.transitionDone` | `{ id, kind }` | `window-transition-done` SSE (kind: `open`/`move`/`zoom`) |
| `windows.opened` | `{ id, title, appId, pid, cmd }` | `window-opened` |
| `windows.closed` | `{ id }` | `window-closed` |
| `windows.updated` | `{ id, title, appId, maximized, fullscreen }` | `window-updated` |
| `windows.focused` | `{ id }` | `window-focused` |
| `template.state` | `{ template, revision, state, hostTimeMs? }` | lightweight `template-state` SSE push / initial snapshot; also delivered to hidden-cached views |
| `template.reloaded` | `{ template }` | `template-reloaded` SSE (planned) |
| `theme.changed` | `{ scope, theme }` | `theme-changed` |
| `stats.updated` | `{ cpu?, memory?, battery?, network? }` | host polling, only while subscribed |
| `host.bridge` | `{ status }` | host connection state changes |

SDK event contract:

- `state.reset` is the full snapshot and drives `onState` / `snapshot()`.
- `stats.reset` and `providers.reset` are partial updates. The SDK merges them
  into `snapshot().stats` / `snapshot().providers` (`stats.snapshot()` /
  `providers.snapshot()`) and notifies `onStats` / `onProviders` without firing
  `onState`.
- `surface.visibility` drives `onVisibility` and updates
  `currentSurface().visible`.
- `on(event, cb)` remains a raw passthrough for any host event, including the
  fine-grained `windows.opened` / `windows.closed` / `windows.updated` /
  `windows.focused` events forwarded by the host from Core to initialized,
  visible surfaces.

Ordering and reconnect rules:

- SSE has no replay. On every connect or reconnect the host fetches a fresh
  snapshot before emitting normal events.
- If a bridge event arrives during resync, the host completes resync first and
  emits a single `state.changed`; no event is dropped silently.
- `template.state` revision is monotonic per template load. On template reload the
  revision restarts and `template.reloaded` is emitted before the next state.
- Slow consumers are coalesced at the host. `state.changed` is at most one
  notification per short interval (target 30–60 Hz) and is a notification only;
  clients refetch snapshots through `invoke("state.snapshot")` or use the SDK
  cache.

## 4. Host methods

Methods are namespaced strings. The host enforces a per-surface capability
allowlist from `webdesk.json` (see `manifest.md`). A missing capability returns
`{ code: "forbidden" }`.

### 4.1 Always available (read-only)

| Method | Capability | Result |
|---|---|---|
| `state.snapshot` | none | `InitialSnapshot` |
| `host.info` | none | `HostInfo` |
| `surface.list` | none | `SurfaceInfo[]` |

### 4.2 Window and workspace methods

| Method | Capability | Params | Result |
|---|---|---|---|
| `windows.focus` | `windows` | `{ id: number }` | `{ ok: true }` |
| `windows.close` | `windows` | `{ id?: number }` | `{ ok: true }` |
| `windows.moveToWorkspace` | `windows` | `{ id: number; workspace: number }` | `{ ok: true }` |
| `windows.setFlags` | `windows` | `{ id: number; floating?: Rect \| null; minimized?: boolean; alwaysOnTop?: boolean; workspace?: number \| null }` | `{ ok: true }` |
| `windows.move` | `windows` | `{ id: number; x: number; y: number }` | `{ ok: true }` |
| `windows.resize` | `windows` | `{ id: number; w: number; h: number }` | `{ ok: true }` |
| `workspace.activate` | `workspace` | `{ index: number }` | `{ ok: true }` |

`Rect` is `{ x, y, w, h }` in physical-fractional logical pixels (same coordinates
as `WindowInfo`). Rules:

- All values must be integers: `x`/`y` within `-1_000_000..=1_000_000`, `w`/`h`
  within `1..=32_768`, `workspace` a non-negative `u32` or `null`. Unknown keys
  are rejected with `invalid-params`. `minimized`/`alwaysOnTop` must be booleans.
- `windows.setFlags` maps directly to Misty `POST /api/window/flags`
  (`floating: null` clears the floating state; omitted fields are preserved).
- `windows.move` reads the window's current size and sets a floating rect at
  `(x, y)`; `windows.resize` keeps the current position and sets the new size.
  Explicit move/resize makes the window floating (it no longer follows tile
  placement until `floating: null` is set).
- `windows.setFlags` / `move` / `resize` verify that the window id currently
  exists in `/api/windows` (`not-found` otherwise).
- `windows.focus` / `close` / `moveToWorkspace` and `workspace.activate` map to
  `/api/focus`, `/api/close`, `/api/window/flags` and `/api/workspace`. Results
  are reflected by later snapshots (`state.reset`) and/or `/api/state`.

The reference `webdesk` Template also handles policy commands via
`template.command`: `layout.set` / `layout.cycle` / `layout.get` (layout policy),
`input.policy.set` (drag/resize buttons+modifiers and click policy; applies
`Misty.setInputPolicy`), and `window.rules.set` (declarative rules; applies
`Misty.setWindowRules`). The Template publishes `layout`, `workspace`,
`workspaceLayouts`, `modes`, `inputPolicy` and `windowRules` in its template
state, and validates/sanitizes command payloads before saving/applying them.
Layout policy (`mode` / `gap`) is stored per workspace in `workspaceLayouts`
(keyed by workspace index); `layout` always reflects the active workspace, so
switching workspaces restores that workspace's layout and publishes it to the
UI. Dragging/resizing floating windows is a Misty native input feature configured
by `inputPolicy` (`dragButton`/`dragMods`, `resizeButton`/`resizeMods`);
keybindings remain in `config.js` (`Misty.setKeybinds`).

### 4.3 Apps

| Method | Capability | Params | Result |
|---|---|---|---|
| `apps.list` | `apps` | none | `AppInfo[]` |
| `apps.launch` | `apps` | `{ id: string }` | `{ ok: true }` |

`apps.launch` resolves only `.desktop` IDs through the existing `/api/launch`
endpoint. There is no arbitrary `spawn` method in the production protocol.

### 4.4 Template state and commands

| Method | Capability | Params | Result |
|---|---|---|---|
| `template.command` | `template` | `{ name: string; payload?: unknown }` | `{ accepted: true }` |
| `template.state` | `template` | none | `TemplateStateEnvelope` |

`template.command` forwards to `POST /api/template/event`. The host validates that
`name` is a non-empty bounded string and that the payload is bounded JSON. The
Template validates the semantic payload and updates its state, then publishes a
new state snapshot. The HTTP acknowledgement means "queued for the active
Template", not "state already updated"; UI code waits for `template.state` with a
new revision (or a typed SDK helper does this).

The reference Template recognizes these policy events (all bounded/sanitized by
the Template):

| `name` | `payload` | Effect |
|---|---|---|
| `layout.set` | `{ mode?: "columns"\|"grid"\|"master"; gap?: number }` | layout policy; relayout |
| `layout.cycle` | none | cycle layout mode; relayout |
| `layout.get` | none | republish state |
| `input.policy.set` | partial `InputPolicy` patch (`clickToFocus`, `raiseOnClick`, `blurOnBackgroundClick`, `focusNewWindows`, `dragButton`, `dragMods`, `resizeButton`, `resizeMods`) | merge/validate and call `Misty.setInputPolicy`; persisted |
| `window.rules.set` | array of ≤64 window-rule objects (keys `appId`, `title`, `cmd`, `floating`, `workspace`, `alwaysOnTop`, `minimized`, `output`, `fullscreen`, `consumeCloseKeys`) | replace and call `Misty.setWindowRules`; persisted |
| `ui.quality.set` | `"full" \| "balanced" \| "minimal"` (or `{ quality }`) | select WebDesk CSS effect quality; persisted and published as `quality` |

Persisted policy is re-applied when the Template loads; invalid payloads are
ignored (state is republished unchanged).

### 4.5 Stats, theme, providers, and surfaces

| Method | Capability | Params | Result |
|---|---|---|---|
| `stats.subscribe` | `stats` | `{ keys: ("cpu"\|"memory"\|"battery"\|"network")[]; intervalMs?: number }` | `{ ok: true }` |
| `stats.unsubscribe` | `stats` | `{}` | `{ ok: true }` |
| `stats.get` | `stats` | none | `StatsSnapshot` |
| `theme.set` | `theme` | `{ patch: object }` | `{ ok: true }` |
| `theme.setFor` | `theme` | `{ output: string; patch: object }` | `{ ok: true }` |
| `providers.list` | `providers` | none | `ProviderEntry[]` |
| `providers.get` | `providers` | `{ id: string }` | `ProviderEntry` or `not-found` |
| `surface.show` | `host.surface` | `{ id: string }` | `{ ok: true }` |
| `surface.hide` | `host.surface` | `{ id: string }` | `{ ok: true }` |
| `surface.setKeyboard` | `host.surface` | `{ id: string; keyboard: "none" \| "on_demand" \| "exclusive" }` | `{ ok: true }` (runtime layer-shell keyboard mode) |
| `surface.setInput` | `host.surface` | `{ id: string; input: "auto" \| "none" }` | `{ ok: true }` (runtime pointer input-region policy) |

### 4.6 Host diagnostics

| Method | Capability | Params | Result |
|---|---|---|---|
| `host.info` | none (baseline) | none | `HostInfo` (includes a `diagnostics` object) |
| `host.diagnostics` | `host.diagnostics` | none | `HostDiagnostics` |

```ts
interface HostDiagnostics {
  uptimeSeconds: number;
  views: number;
  surfaces: Array<{ id: string; output: string; initialized: boolean; hidden: boolean }>;
  webProcessTerminations: Record<string, number>; // per surface id
  totalWebProcessTerminations: number;
  lastWebProcessTermination: { surface: string; reason: string } | null;
}
```

`webProcessTerminations` counts WebKit content-process terminations observed by
the host (crash or kill). The host reloads the affected surface automatically and
records the event so a page or an operator can tell that a surface was
restarted.

- Stats are polled lazily by the host only while at least one view is subscribed;
  the default interval is 1000 ms. CPU/memory/net/battery endpoints are cheap but
  should not be polled by several views independently.
- `theme.set*` applies through the existing bridge theme endpoints. A Template may
  instead own theme patches and send them through `template.command` if it wants
  the Template to remain the only policy owner.
- `surface.show` / `surface.hide` only control host-owned surfaces. Hidden
  surfaces do not hold keyboard focus. Showing an `exclusive` overlay requests
  keyboard focus; hiding it must release focus back to the active window.
- `surface.setKeyboard` updates the layer-shell keyboard interactivity of all
  views for that surface (`none` / `on_demand` / `exclusive`);
  `surface.setInput` updates the pointer input-region policy (`auto` / `none`).
- Providers are declared in the manifest (`manifest.md` §3.3). The host polls
  them on independent threads and pushes `providers.reset` to surfaces with the
  `providers` capability when their values change (this does not trigger a full
  `state.reset`). Only surfaces with the `providers` capability receive
  `snapshot.providers` and may call `providers.*`. There is no provider mutation or arbitrary command
  method; command argv/path/interval are fixed by trusted manifest config.

## 5. Errors and limits

```json
{ "code": "forbidden", "message": "surface panel lacks capability template" }
```

Stable codes:

| Code | Meaning |
|---|---|
| `forbidden` | surface lacks capability or origin is not allowed |
| `invalid-params` | schema/type/size validation failed |
| `not-found` | unknown window, app, surface, or template |
| `unavailable` | active Template or bridge is not ready |
| `rate-limited` | host or bridge rejected a burst of calls |
| `internal` | unexpected host/engine failure |

Limits (implemented in host unless marked Core):

- Whole host page message JSON: 64 KiB (dropped before parse); template command
  payload JSON: 256 KiB (host/Core); Core template state: 512 KiB.
- Template event name: 128 bytes; all host invocations are rate-limited per
  surface with a 30-token bucket refilled at 30/s (burst returns `rate-limited`;
  bridge also rate-limits independently).
- JSON nesting depth is bounded by serde_json's recursion limit; malformed JSON
  or invalid message shapes are dropped/logged without crashing the host.
- Host must validate params before forwarding. Bridge 400/403/429 responses are
  mapped to the codes above; the page never sees raw bridge bodies.
- Window-management params: integer coordinates within `±1_000_000`; window
  sizes `1..=32_768`; unknown keys rejected (`invalid-params`); non-existent
  windows return `not-found` for `windows.setFlags` / `move` / `resize`.
- Pages receive the production CSP through WebKitGTK's header-like
  `default-content-security-policy` (`connect-src 'none'`, `frame-ancestors
  'none'`); see `security.md`.

## 6. Misty bridge mapping

| Host concern | Misty source | Notes |
|---|---|---|
| identity/version | `GET /api/version` | abort if `api != "1"` |
| active template | `GET /api/templates` | `active` field |
| windows | `GET /api/windows`, `/events` | window events and `state-changed` |
| outputs | `GET /api/outputs` | usable area updates via `state-changed` |
| workspaces | `GET /api/state`, `ext-workspace-v1` | active index; fixed 0..9 indices |
| theme | `GET /api/theme`, `theme-changed` | per-output patches |
| animation/motion | `GET /api/state` (`animation`) and config/env | `reducedMotion` must be honored by Web UI |
| apps | `GET /api/apps`, `POST /api/launch` | `.desktop` ids only |
| template state | `GET /api/template/state`, SSE `template-state` | planned stable core additions |
| template commands | `POST /api/template/event` | planned stable core additions |
| stats | `GET /api/stats/{cpu,memory,battery,network}` | host polls lazily |
| providers | manifest `providers` (`file` / `command`) | host-owned read-only data, capability `providers` |

The host reads the bridge token from `$MISTY_BRIDGE_TOKEN` or
`$XDG_RUNTIME_DIR/misty-bridge-token` (mode 0600), and uses `$MISTY_BRIDGE_PORT`
with a default of 3939. It must not log the token or include it in URLs.

## 7. Versioning

- The bootstrap protocol version is an integer (`1` initially).
- Additive fields and events are allowed within the same major version; consumers
  ignore unknown fields/events.
- Removing or changing the meaning of an existing method/payload requires a new
  protocol version and a documented migration path.
- `InitialSnapshot.compositor.apiVersion` is informational; capability checks and
  `api == "1"` are the compatibility gate.

## 8. Open questions (to resolve in Phase 1)

1. Exact names and shapes of the core Template event/state API
   (`/api/template/event`, `publishTemplateState`, `template-state`).
2. Whether the initial bridge uses TCP + token or prefers the Unix socket for all
   host connections (both are supported by Misty).
3. Fine-grained stats subscription semantics (per-view reference counting vs
   host-wide union).
4. Whether `surface.show/hide` is enough for the prototype or layer properties
   (anchor/height/keyboard mode) need runtime updates too.
