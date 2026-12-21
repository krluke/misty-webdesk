(function () {
  const MODES = ["columns", "grid", "master"];
  const DEFAULT = { mode: "columns", gap: 12 };

  function sanitize(raw) {
    const out = { mode: DEFAULT.mode, gap: DEFAULT.gap };
    if (raw && typeof raw === "object") {
      if (typeof raw.mode === "string" && MODES.includes(raw.mode)) {
        out.mode = raw.mode;
      }
      if (typeof raw.gap === "number" && Number.isFinite(raw.gap)) {
        out.gap = Math.max(0, Math.min(48, Math.round(raw.gap)));
      }
    }
    return out;
  }

  let state = sanitize(typeof Misty.loadState === "function" ? Misty.loadState() : null);

  function publish() {
    Misty.publishTemplateState({
      layout: { mode: state.mode, gap: state.gap },
      modes: MODES.slice(),
    });
  }

  function persistAndRelayout() {
    Misty.saveState(state);
    Misty.relayout();
    publish();
  }

  function applyPatch(patch) {
    if (!patch || typeof patch !== "object") return false;
    let changed = false;
    if (typeof patch.mode === "string" && MODES.includes(patch.mode)) {
      state.mode = patch.mode;
      changed = true;
    }
    if (typeof patch.gap === "number" && Number.isFinite(patch.gap)) {
      const gap = Math.max(0, Math.min(48, Math.round(patch.gap)));
      if (gap !== state.gap) {
        state.gap = gap;
        changed = true;
      }
    }
    return changed;
  }

  Misty.on("template-event", function (ev) {
    if (!ev || typeof ev !== "object") return;
    if (ev.name === "layout.cycle") {
      const idx = MODES.indexOf(state.mode);
      state.mode = MODES[(idx + 1) % MODES.length];
      persistAndRelayout();
    } else if (ev.name === "layout.set") {
      if (applyPatch(ev.payload)) {
        persistAndRelayout();
      } else {
        publish();
      }
    } else if (ev.name === "layout.get") {
      publish();
    }
  });

  globalThis.__misty_on_layout = function (windows, output) {
    const list = Array.isArray(windows) ? windows : [];
    if (list.length === 0) return [];
    if (state.mode === "grid") {
      return Misty.layout.grid(list, output, {
        gap: state.gap,
        cols: Math.max(1, Math.ceil(Math.sqrt(list.length))),
      });
    }
    if (state.mode === "master") {
      return Misty.layout.masterStack(list, output, { gap: state.gap });
    }
    return Misty.layout.columns(list, output, { gap: state.gap });
  };

  publish();
})();
