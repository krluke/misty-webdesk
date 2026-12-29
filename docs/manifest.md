# WebDesk Template Manifest (`ui/webdesk/webdesk.json`)

> **Status: Design / Pre-prototype**
> The manifest is a `misty-webdesk` convention. Misty Core does not read or
> validate this file; it only serves the active Template's `ui/` tree and runs
> `config.js`.

## 1. Purpose

A Misty Template owns window-management policy in `config.js` / `lib/*.js`, but
the WebDesk host must know which Web surfaces to create and how they should be
attached to the compositor. The manifest declares that surface topology:

```text
mydesk/
  template.json
  config.js                 # Misty V8 policy: layout, rules, keybinds, commands
  lib/                      # built JS imported by config.js
  ui/
    webdesk/
      webdesk.json          # host manifest (this document)
      index.html            # WebView page(s), built from HTML/CSS/TS
      assets/...
```

Location and resolution:

- **Production:** the host loads the manifest from the active Template's
  `/ui/webdesk/webdesk.json` URL through Misty's static UI server. It never needs
  direct filesystem access to the Template directory.
- **Development:** `webdesk-host --dev-url http://127.0.0.1:<port>` loads pages
  from the dev server; `--manifest <path-or-url>` selects the manifest source.
- A missing or invalid manifest is a host configuration error. The host exits
  nonzero with a diagnostic; it must not crash the compositor or modify
  `config.js`.

## 2. Minimal example

```json
{
  "version": 1,
  "surfaces": [
    {
      "id": "background",
      "page": "background.html",
      "layer": "background",
      "anchor": ["top", "bottom", "left", "right"],
      "keyboard": "none",
      "capabilities": []
    },
    {
      "id": "panel",
      "page": "index.html?surface=panel",
      "layer": "top",
      "anchor": ["top", "left", "right"],
      "width": 0,
      "height": 36,
      "exclusiveZone": 36,
      "keyboard": "on_demand",
      "capabilities": ["windows", "workspace", "template", "apps"]
    },
    {
      "id": "overlay",
      "page": "index.html?surface=overlay",
      "layer": "overlay",
      "anchor": ["top", "bottom", "left", "right"],
      "keyboard": "exclusive",
      "visible": false,
      "capabilities": ["windows", "workspace", "template", "apps", "host.surface"]
    }
  ]
}
```

Each WebKit surface is created as one `wlr-layer-shell` surface per matching
output, with its own WebView. A single SPA may serve multiple surfaces using the
`?surface=<id>` query parameter.

Background renderer selection:

- `engine: "native"` (recommended default for the reference template) draws
  workspace-reactive gradients, HUD text, and transitions directly in the host
  with GTK/Cairo. It creates **no WebKitWebProcess** for the background.
- `engine: "webkit"` keeps the full HTML/CSS/JS background surface: CSS
  animations, animated GIFs, `<canvas>`/WebGL, local `/ui/` media, and (when
  explicitly granted capabilities and an input-capable layer are configured)
  interactive JS backgrounds. It costs one WebKit content process.
- The reference template keeps `background.html` and can switch between modes by
  changing only `"engine"` in `webdesk.json` (`"native"` ↔ `"webkit"`).

## 3. Schema (version 1)

### 3.1 Top level

| Field | Type | Required | Contract |
|---|---|---|---|
| `version` | integer | yes | Must be `1`. Unknown future versions are rejected. |
| `surfaces` | array | yes | Non-empty list of surface definitions. `id` values must be unique. |
| `providers` | array | no (`[]`) | Optional user-defined read-only data providers. `id` values must be unique. |

Unknown top-level fields are ignored for forward compatibility.

### 3.3 User-defined providers (`providers`)

Providers let a user declare read-only host-collected data for Web UI widgets
without adding binaries to the Template. They are trusted user configuration,
like `config.js`: installing a Template that declares a command provider grants
the host permission to run that argv as the logged-in user. Pages can only read
normalized results through the `providers` capability; they cannot choose
commands, arguments, paths, or intervals.

| Field | Type | Default | Contract |
|---|---|---|---|
| `id` | string | — | Required. Matches `[a-z0-9][a-z0-9_-]*`, max 32 bytes. Unique among providers. Available as `snapshot.providers[id]`. |
| `kind` | enum | — | Required: `"file"` or `"command"`. |
| `format` | enum | `"text"` | `"text"` (UTF-8 string) or `"json"` (parsed JSON value). |
| `intervalMs` | integer | `5000` | Poll interval, `1000..3600000` ms. |
| `timeoutMs` | integer | `2000` | Command timeout, `100..30000` ms (command providers). |
| `path` | string | — | Required for `kind: "file"`: absolute path, max 4096 bytes, no control characters/NUL. Read up to 64 KiB per poll. |
| `command` | array of string | — | Required for `kind: "command"`: non-empty argv (`1..32` items, each max 2048 bytes, total max 8192 bytes, no control characters/NUL). Executed directly without a shell; stdout only; stderr discarded; max 64 KiB captured. |

Provider result shape pushed in snapshots to surfaces with the `providers`
capability:

```json
{
  "providers": {
    "loadavg": {
      "id": "loadavg",
      "kind": "file",
      "format": "text",
      "intervalMs": 5000,
      "status": "ok",
      "value": "0.12 0.20 0.15 1/234 5678",
      "error": null,
      "updatedAtMs": 1700000000000
    }
  }
}
```

`status` is `"pending"` (initial), `"ok"`, or `"error"` (with an error message,
never raw stderr or command output). Provider polling runs on independent host
threads; errors are isolated per provider and logged only when the state
changes. Surfaces without the `providers` capability do not receive the
`providers` field in snapshots. Native D-Bus providers are intentionally not
built in yet; a command provider may invoke a user-chosen helper such as
`busctl`/`gdbus` and emit JSON/text.

### 3.2 Surface fields

| Field | Type | Default | Contract |
|---|---|---|---|
| `id` | string | — | Required. Matches `[a-z0-9][a-z0-9_-]*`, max 32 bytes. Used by `surface.show/hide` and SDK surface info. |
| `page` | string | `""` | Relative URL under the Web UI base (`/ui/webdesk/` in production). Required for `engine: "webkit"`; optional for `engine: "native"` (ignored). Must not be absolute, start with `//`, contain `..` path segments, or use a non-allowed scheme. May include a query string. |
| `engine` | enum | `"webkit"` | `"webkit"` (WebKitGTK WebView; required for panels, overlays, and rich backgrounds) or `"native"` (host-drawn GTK/Cairo surface; only valid on `layer: "background"`). |
| `nativeBackground` | object | — | Native background configuration; only valid with `engine: "native"`. Fields: `hud` (bool, default `true`), `transitionMs` (`0..=5000`, default `900`), `word` (string, max 64, default `"WEB DESK"`), `palettes` (max 32 entries). Each palette has `name`, `accent`, `accent2`, `base`, `deep`, and optional `glowA`/`glowB`/`glowC` as `#rrggbb` colors. `palettes` is indexed by workspace number (empty uses a built-in default palette). |
| `hiddenCacheMs` | integer | `0` | Max `300000`. After `surface.hide`, keep the WebView warm (window unmap) for this duration so a quick re-show reuses the process. `0` destroys immediately. |
| `layer` | enum | — | Required. `background`, `bottom`, `top`, or `overlay`. Maps to `wlr-layer-shell` layer. |
| `anchor` | array of enum | `[]` | Subset of `top`, `bottom`, `left`, `right`. Duplicates rejected. Empty means anchored nowhere (host/compositor decides placement). |
| `width` | integer | `0` | Logical px. `0` means "unconstrained in width" (fill between anchored edges where applicable). Positive values set the layer size request. |
| `height` | integer | `0` | Logical px. `0` means "unconstrained in height". |
| `margin` | object | `{ "top": 0, "right": 0, "bottom": 0, "left": 0 }` | Logical px, non-negative integers. Unknown keys rejected. |
| `exclusiveZone` | integer | `0` | `-1` means auto exclusive zone based on surface size; `0` or positive is an explicit logical px reservation. Only meaningful for `top` / `bottom` panel surfaces. |
| `keyboard` | enum | `"none"` | `none`, `on_demand`, or `exclusive`. Maps to `wlr-layer-shell` keyboard interactivity. `exclusive` should only be used for modal launchers/overlays that are shown deliberately. |
| `visible` | boolean | `true` | Initial visibility. If `false`, the host creates the surface only on `surface.show(id)`. |
| `capabilities` | array of string | `[]` | Host method capabilities allowed for this surface. See §4. Unknown capability names are rejected. |
| `namespace` | string | `webdesk-<id>` | Optional layer-shell namespace for `/api/layers` diagnostics. Matches `[a-zA-Z0-9_-]+`, max 64 bytes. |
| `output` | string | `"*"` | `"*"` (all outputs) or an explicit Misty output name. A literal output name creates the surface only on that output. |
| `onShow` | string | `"focus"` | Optional behavior for `surface.show`: `"focus"` (default; map with its declared keyboard mode) or `"passive"` (map without requesting focus, for non-interactive surfaces). Mostly useful for overlays. |
| `transparent` | boolean | `false` | WebKit surfaces only. Render with a transparent WebKit/GTK background (the page must keep `html`/`body` transparent). Useful for foreground chrome over compositor windows. |
| `input` | enum | `"auto"` | Pointer input policy: `"auto"` (normal surface input region) or `"none"` (empty Wayland input region; pointer events pass through to surfaces below). |

Validation rules:

- Integers must be finite JSON numbers, converted to non-negative `i32`/logical
  pixels; booleans are not numbers.
- `page` is resolved against the host's allowed Web UI base. URL fragments and
  query strings are preserved. The resolved origin must equal the allowed origin.
- Layer-shell size semantics follow Misty `wlr-layer-shell`: a `0` dimension is
  unconstrained; the host configures GTK/WebKit sizing accordingly and must verify
  the resulting configure size before relying on it.
- `exclusiveZone != 0` on non-`top`/`bottom` layers is a validation error.
- `exclusive` keyboard mode with `visible: true` steals focus on map by design and
  should be limited to intentionally modal surfaces.
- Surface `id` is not a security boundary by itself; capabilities and page origin
  are both enforced.

## 4. Capabilities

Capabilities map to prefixes of host methods in `protocol.md`:

| Capability | Allowed method prefixes |
|---|---|
| `windows` | `windows.*` — `focus`, `close`, `moveToWorkspace`, `setFlags`, `move`, `resize` (see `protocol.md` §4.2); enables per-window runtime window-management commands. Layout/rules/input-policy mutations remain Template policy commands (`template` capability). |
| `workspace` | `workspace.*` |
| `template` | `template.command`, `template.state` |
| `apps` | `apps.*` |
| `stats` | `stats.*` |
| `theme` | `theme.*` |
| `providers` | `providers.list`, `providers.get`, plus `snapshot.providers` |
| `host.surface` | `surface.show`, `surface.hide`, `surface.setKeyboard`, `surface.setInput` |
| `host.diagnostics` | `host.*` read-only diagnostics (if added) |

Read-only baseline methods (`state.snapshot`, `host.info`, `surface.list`) are
always available. There is no capability for arbitrary shell execution, raw
bridge requests, `/api/eval`, or file access.

Recommended defaults:

- `background`: no capabilities.
- `panel`: `windows`, `workspace`, `template`, `apps`, optionally `stats`/`theme`.
- `overlay`: the same as the panel plus `host.surface` if it can open/close other
  host surfaces.

If a surface has multiple pages for different modes (for example launcher and
overview), they still share the surface's capability set. Split into separate
surfaces if a narrower capability set is required.

## 5. Surface lifecycle

1. The host discovers the active Template and loads the manifest before creating
   any surface.
2. For each output that matches a surface's `output` selector, the host creates a
   layer-shell surface with the declared namespace, layer, anchor, size, margin,
   exclusive zone, and keyboard mode, then loads the page in a WebView.
3. Initially visible surfaces map in manifest order. Backgrounds and panels are
   expected to be visible; modal overlays should start hidden.
4. `surface.hide(id)` destroys or unmaps the surface (the implementation should
   prefer destroying the layer surface) so Misty releases keyboard focus back to
   the active window. The WebView may be kept alive for fast re-show, but no input
   or focus may reach a hidden surface.
5. `surface.show(id)` recreates/maps the surface. If `onShow` is `focus` and the
   keyboard mode can receive focus, Misty's layer-shell rules decide acquisition
   (an `exclusive` surface receives focus on map). The host must not simulate key
   events to grab focus.
6. On output hotplug, surfaces for the new output are created from the same
   manifest and hidden state; surfaces for a removed output are destroyed. State
   inside a crashed WebView is not assumed to be recoverable.
7. A WebView crash restarts that surface only. Repeated crashes use backoff and
   are reported through host diagnostics; Misty itself is unaffected.

## 6. Development and mock preview

- In browser mock mode, the same manifest shapes are supplied by the mock
  provider so panel/overlay components can be previewed as ordinary DOM regions.
- The mock does not create layer-shell surfaces. It simulates `surface.show/hide`
  and emits fake focus/capability state.
- `webdesk-host --dev-url` must still enforce the same capability checks and
  origin policy, except the allowed origin is the explicit localhost dev URL.
  The dev server must not be exposed on a network interface by default.

## 7. CLI and diagnostics (target)

- `webdesk-host --check-manifest <path-or-url>`: validate JSON and print errors,
  nonzero exit on invalid input.
- `--manifest <path-or-url>`, `--dev-url <url>`, `--template <name>` (for
  diagnostics), `--version`, `--help`.
- When started against Misty, the host reads bridge settings from runtime env;
  `/api/layers` reveals the actual layer namespaces and geometry, and the host
  logs manifest, template, and Web UI load failures with enough context to debug
  from the session journal.

## 8. Open questions (to resolve in Phase 1)

1. Whether per-surface keyboard mode should be updatable at runtime by a host
   method, or whether modal surfaces should always be a separate `overlay` surface.
2. Exact size/anchor behavior mapping to `gtk4-layer-shell` for zero dimensions
   and auto exclusive zones; confirm on real Misty DRM.
3. Multi-page per surface vs one WebView per page; the initial implementation
   assumes one page/WebView per surface and a SPA query switch inside a surface.
4. CSP delivery strategy for production pages: resolved — Phase 5 uses
   WebKitGTK's `default-content-security-policy` property, which applies like an
   HTTP header to all loaded content including navigation (see `security.md`).
