# WPE WebKit Spike Status

> **Result: not selected for Phase 1 (2026-12-21).**
> This directory records the Phase 0 dependency check; no WPE engine build was
> started because WPE WebKit is not available in the nixpkgs used by the test
> environment.

## Dependency probe

Using the same `nixpkgs` as the WebKitGTK spike:

```sh
nix search nixpkgs 'wpe'
```

returned only:

- `libwpe` `1.16.3` (general-purpose WPE support library)
- `libwpe-fdo` `1.16.1` (Freedesktop backend)

`nixpkgs#wpewebkit` is not an attribute. The `cog` attribute in this nixpkgs is
Grafana's Go `cog` tool, not the WPE `cog` browser launcher.

## Why this matters

`libwpe` and `libwpe-fdo` alone do not provide a WebView/engine. A WPE spike
would additionally require:

1. packaging or building WPE WebKit from source for NixOS,
2. implementing or integrating a Wayland layer-shell surface host and buffer
   presentation for WPE,
3. wiring input and IME (text-input-v3 / input-method-v2 / fcitx5) into the
   Web engine,
4. handling accessibility, crash isolation, and dev tooling.

That is significantly larger than the Phase 0/Phase 1 timebox, while the
WebKitGTK + `gtk4-layer-shell` spike already validated layer surfaces, focus
modes, keyboard input, script messaging, and fcitx5 + mozc composition on Misty.

## Decision

- Phase 1 implements `webdesk-host` with WebKitGTK (`webkitgtk-6.0`) + GTK4 +
  `gtk4-layer-shell`.
- Keep host engine code isolated behind a small internal boundary so a future
  WPE backend remains possible.
- Revisit WPE only if it becomes available in nixpkgs or if a concrete
  performance/embedding requirement justifies a custom engine build.
