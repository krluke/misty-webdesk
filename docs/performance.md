# Performance measurements and regression gates

`scripts/perf-host.sh` measures a nested `winit` Misty session with
`webdesk-host` in two scenarios:

1. Reference WebDesk template (native background, panel, hidden overlay cache).
2. Fullscreen CSS animation fixture (host process tree + compositor frame loop).

Measured values include host startup, host process-tree RSS/PSS/CPU, and
compositor frame counters. Run it from the Misty devShell on a machine with an
active Wayland session:

```sh
nix develop /path/to/Compositor -c bash scripts/perf-host.sh
```

Optional regression gates (unset by default; a violation exits non-zero):

```sh
PERF_MAX_IDLE_CPU_PCT=10 \
PERF_MAX_IDLE_PSS_MB=400 \
PERF_MAX_ANIM_CPU_PCT=80 \
PERF_MAX_ANIM_PSS_MB=400 \
scripts/perf-host.sh
```

Choose thresholds per machine/CI runner after collecting a few samples; the
script reports raw numbers so thresholds can be tuned without editing it.

## Baseline snapshot

Nested `winit` run on 2026-12-29 (5 s windows, native background, debug build):

```text
HOST_STARTUP_MS=1321
HOST_TREE_PROCS=8
HOST_TREE_RSS_KB=420780
HOST_TREE_PSS_KB=227102
HOST_TREE_CPU_PCT=1.60
MISTY_FRAMES_DELTA=0
MISTY_FRAMES_SKIPPED_DELTA=98
ANIMATION_HOST_STARTUP_MS=896
ANIMATION_HOST_TREE_RSS_KB=402644
ANIMATION_HOST_TREE_PSS_KB=203417
ANIMATION_HOST_TREE_CPU_PCT=54.40
ANIMATION_MISTY_FRAMES_DELTA=131
```

Notes:

- These numbers come from a nested debug build over a software Wayland parent;
  they are best used for relative comparisons on the same machine.
- `tests/e2e-host.sh` covers overlay hidden-cache reuse, visibility events, and
  TTL expiry/recreation; `scripts/perf-host.sh` complements it with process and
  frame measurements.
