import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const layoutCode = fs.readFileSync(path.join(ROOT, "templates/webdesk/lib/layout.js"), "utf8");

function makeContext() {
  const events = new Map();
  let published = null;
  let saved = null;
  let relayoutCalls = 0;
  const layout = {
    columns(windows, out, opts = {}) {
      const gap = opts.gap ?? 0;
      const n = Math.max(1, windows.length);
      const w = Math.floor((out.w - gap * (n - 1)) / n);
      return windows.map((win, i) => ({ id: win.id, x: i * (w + gap), y: 0, w, h: out.h }));
    },
    grid(windows, out, opts = {}) {
      const gap = opts.gap ?? 0;
      const cols = Math.max(1, opts.cols ?? Math.ceil(Math.sqrt(windows.length)));
      const w = Math.floor((out.w - gap * (cols - 1)) / cols);
      return windows.map((win, i) => ({
        id: win.id,
        x: (i % cols) * (w + gap),
        y: Math.floor(i / cols) * (out.h + gap) / Math.max(1, Math.ceil(windows.length / cols)),
        w,
        h: Math.floor(out.h / Math.max(1, Math.ceil(windows.length / cols))),
      }));
    },
    masterStack(windows, out, opts = {}) {
      return layout.columns(windows, out, opts);
    },
  };
  const Misty = {
    layout,
    loadState: () => null,
    saveState: (s) => {
      saved = s;
      return true;
    },
    publishTemplateState: (s) => {
      published = s;
      return true;
    },
    relayout: () => {
      relayoutCalls++;
      return true;
    },
    on: (type, cb) => {
      if (!events.has(type)) events.set(type, []);
      events.get(type).push(cb);
      return () => {};
    },
    log: () => {},
  };
  const context = { Misty, console };
  vm.createContext(context);
  vm.runInContext(layoutCode, context, { filename: "layout.js" });
  return {
    context,
    emit: (type, ev) => (events.get(type) || []).forEach((cb) => cb(ev)),
    state: () => ({ published, saved, relayoutCalls }),
  };
}

test("reference layout groups windows per output and keeps output-local placements", () => {
  const { context, state } = makeContext();
  const outputs = [
    { name: "eDP-1", w: 800, h: 600, active: true },
    { name: "HDMI-1", w: 1000, h: 800, active: false },
  ];
  const windows = [
    { id: 1, output: "eDP-1" },
    { id: 2, output: "HDMI-1" },
    { id: 3, output: "HDMI-1" },
  ];
  const placements = context.__misty_on_layout(windows, outputs[0], outputs);
  assert.equal(placements.length, 3);
  const p1 = placements.find((p) => p.id === 1);
  const p2 = placements.find((p) => p.id === 2);
  const p3 = placements.find((p) => p.id === 3);
  assert.equal(p1.output, "eDP-1");
  assert.equal(p2.output, "HDMI-1");
  assert.equal(p3.output, "HDMI-1");
  assert.equal(p1.w, 800);
  assert.equal(p2.w, (1000 - 12) / 2);
  assert.equal(p2.x, 0);
  assert.equal(p3.x, p2.w + 12);
  assert.equal(state().published.layout.mode, "columns");
});

test("template layout events update persisted state and request relayout", () => {
  const { context, emit, state } = makeContext();
  emit("template-event", { name: "layout.set", payload: { mode: "grid", gap: 24 } });
  assert.equal(state().published.layout.mode, "grid");
  assert.equal(state().published.layout.gap, 24);
  assert.equal(state().saved.gap, 24);
  assert.equal(state().relayoutCalls, 1);
  emit("template-event", { name: "layout.cycle" });
  assert.equal(state().published.layout.mode, "master");
  assert.equal(state().relayoutCalls, 2);
  const windows = [
    { id: 10, output: "eDP-1" },
    { id: 11, output: "eDP-1" },
  ];
  const out = [{ name: "eDP-1", w: 800, h: 600 }];
  const placements = context.__misty_on_layout(windows, out[0], out);
  assert.equal(placements.length, 2);
  assert.ok(placements.every((p) => p.output === "eDP-1"));
});
