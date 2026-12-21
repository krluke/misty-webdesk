"use strict";
// TypeScript source for templates/webdesk/lib/layout.js.
// Build with: npm run build:template
// Layout policy is the single source of truth for the reference WebDesk
// template; the Web UI sends high-level template events only.
const MODES = ["columns", "grid", "master"];
const DEFAULT_STATE = { mode: "columns", gap: 12 };
function sanitize(raw) {
    const out = { mode: DEFAULT_STATE.mode, gap: DEFAULT_STATE.gap };
    if (raw && typeof raw === "object") {
        const obj = raw;
        if (typeof obj.mode === "string" && MODES.includes(obj.mode)) {
            out.mode = obj.mode;
        }
        if (typeof obj.gap === "number" && Number.isFinite(obj.gap)) {
            out.gap = Math.max(0, Math.min(48, Math.round(obj.gap)));
        }
    }
    return out;
}
let state = sanitize(Misty.loadState());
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
    if (!patch || typeof patch !== "object")
        return false;
    const obj = patch;
    let changed = false;
    if (typeof obj.mode === "string" && MODES.includes(obj.mode)) {
        state.mode = obj.mode;
        changed = true;
    }
    if (typeof obj.gap === "number" && Number.isFinite(obj.gap)) {
        const gap = Math.max(0, Math.min(48, Math.round(obj.gap)));
        if (gap !== state.gap) {
            state.gap = gap;
            changed = true;
        }
    }
    return changed;
}
Misty.on("template-event", (ev) => {
    if (!ev || typeof ev !== "object")
        return;
    if (ev.name === "layout.cycle") {
        const idx = MODES.indexOf(state.mode);
        state.mode = MODES[(idx + 1) % MODES.length];
        persistAndRelayout();
    }
    else if (ev.name === "layout.set") {
        if (applyPatch(ev.payload)) {
            persistAndRelayout();
        }
        else {
            publish();
        }
    }
    else if (ev.name === "layout.get") {
        publish();
    }
});
function layoutFor(windows, output) {
    if (windows.length === 0)
        return [];
    if (state.mode === "grid") {
        return Misty.layout.grid(windows, output, {
            gap: state.gap,
            cols: Math.max(1, Math.ceil(Math.sqrt(windows.length))),
        });
    }
    if (state.mode === "master") {
        return Misty.layout.masterStack(windows, output, { gap: state.gap });
    }
    return Misty.layout.columns(windows, output, { gap: state.gap });
}
function layoutAll(windows, focusedOutput, outputs) {
    const list = Array.isArray(windows) ? windows : [];
    if (list.length === 0)
        return [];
    const outputList = Array.isArray(outputs) && outputs.length > 0
        ? outputs
        : focusedOutput
            ? [focusedOutput]
            : [];
    const byName = new Map();
    for (const out of outputList) {
        if (out && typeof out.name === "string")
            byName.set(out.name, out);
    }
    const fallbackName = focusedOutput && typeof focusedOutput.name === "string"
        ? focusedOutput.name
        : outputList[0]?.name ?? "";
    const groups = new Map();
    for (const win of list) {
        let name = typeof win.output === "string" && byName.has(win.output) ? win.output : fallbackName;
        if (!byName.has(name) && byName.size > 0) {
            name = outputList[0].name;
        }
        const group = groups.get(name) ?? [];
        group.push(win);
        groups.set(name, group);
    }
    const placements = [];
    for (const [outputName, group] of groups) {
        const output = byName.get(outputName) ?? focusedOutput;
        const computed = layoutFor(group, output);
        for (const placement of computed) {
            placements.push({ ...placement, output: outputName || placement.output });
        }
    }
    return placements;
}
globalThis.__misty_on_layout = layoutAll;
publish();
