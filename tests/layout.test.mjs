import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const plain = (value) => JSON.parse(JSON.stringify(value));
const layoutCode = fs.readFileSync(path.join(ROOT, "templates/webdesk/lib/layout.js"), "utf8");

function makeContext(initialState = null) {
  const events = new Map();
  let published = null;
  let saved = null;
  let relayoutCalls = 0;
  let windowList = [];
  const inputPolicies = [];
  const windowRuleCalls = [];
  const windowFlagsCalls = [];
  const workspaceCalls = [];
  let resolvedWorkspace = 0;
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
    loadState: () => initialState,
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
    windows: () => windowList.map((win) => ({ ...win })),
    workspace: () => resolvedWorkspace,
    sleep: () => Promise.resolve(),
    setWorkspace: (index) => {
      resolvedWorkspace = Number(index);
      workspaceCalls.push(resolvedWorkspace);
      return true;
    },
    setWindowFlags: (id, flags) => {
      windowFlagsCalls.push([id, JSON.parse(JSON.stringify(flags))]);
      windowList = windowList.map((win) => (win.id === id ? { ...win, ...flags } : win));
      return true;
    },
    setInputPolicy: (policy) => {
      inputPolicies.push(JSON.parse(JSON.stringify(policy)));
      return true;
    },
    setWindowRules: (rules) => {
      windowRuleCalls.push(JSON.parse(JSON.stringify(rules)));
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
    setWindows: (list) => {
      windowList = list.map((win) => ({ ...win }));
    },
    setCoreWorkspace: (index) => {
      resolvedWorkspace = Number(index);
    },
    state: () => ({
      published,
      saved,
      relayoutCalls,
      inputPolicies,
      windowRuleCalls,
      windowFlagsCalls,
      workspaceCalls,
      resolvedWorkspace,
    }),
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
  assert.equal(state().saved.workspaceLayouts["0"].gap, 24);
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

test("template publishes default input policy and applies saved policy on load", () => {
  const fresh = makeContext();
  assert.equal(fresh.state().published.inputPolicy.dragButton, "left");
  assert.deepEqual(plain(fresh.state().published.inputPolicy.dragMods), ["ctrl", "alt"]);
  assert.equal(fresh.state().inputPolicies.length, 1);
  assert.deepEqual(
    plain(fresh.state().inputPolicies[0]),
    plain(fresh.state().published.inputPolicy),
  );

  const restored = makeContext({
    mode: "master",
    gap: 18,
    inputPolicy: {
      clickToFocus: false,
      dragButton: "right",
      dragMods: ["logo"],
      resizeButton: 49,
      resizeMods: ["ctrl", "bogus", "ctrl", "alt"],
    },
    windowRules: [{ appId: "foot", floating: true }],
  });
  assert.equal(restored.state().published.layout.mode, "master");
  assert.equal(restored.state().published.inputPolicy.clickToFocus, false);
  assert.equal(restored.state().published.inputPolicy.dragButton, "right");
  assert.deepEqual(plain(restored.state().published.inputPolicy.dragMods), ["logo"]);
  assert.equal(restored.state().published.inputPolicy.resizeButton, 49);
  assert.deepEqual(plain(restored.state().published.inputPolicy.resizeMods), ["ctrl", "alt"]);
  assert.equal(restored.state().windowRuleCalls.length, 1);
  assert.deepEqual(plain(restored.state().windowRuleCalls[0]), [{ appId: "foot", floating: true }]);
});

test("template input policy and window rule events validate and publish state", () => {
  const { emit, state } = makeContext();
  emit("template-event", {
    name: "input.policy.set",
    payload: { dragButton: "right", dragMods: ["logo"], clickToFocus: false, unknown: 1, resizeButton: "bogus" },
  });
  assert.equal(state().published.inputPolicy.clickToFocus, false);
  assert.equal(state().published.inputPolicy.dragButton, "right");
  assert.deepEqual(plain(state().published.inputPolicy.dragMods), ["logo"]);
  assert.equal(state().published.inputPolicy.resizeButton, "right");
  assert.equal(state().inputPolicies.length, 2);
  assert.equal(state().saved.inputPolicy.dragButton, "right");

  emit("template-event", {
    name: "window.rules.set",
    payload: [
      { appId: "pavucontrol", floating: true, alwaysOnTop: true },
      { title: "Picture-in-Picture", floating: { x: 40, y: 40, w: 480, h: 270 } },
    ],
  });
  assert.equal(state().published.windowRules.length, 2);
  assert.equal(state().windowRuleCalls.length, 1);
  assert.equal(state().windowRuleCalls[0][0].appId, "pavucontrol");
  assert.equal(state().saved.windowRules.length, 2);
  emit("template-event", { name: "window.rules.set", payload: "not-an-array" });
  assert.equal(state().windowRuleCalls.length, 1);

  // Invalid rules payload (unknown key / non-array) keeps previous rules.
  emit("template-event", { name: "window.rules.set", payload: [{ appId: "x", bogus: true }] });
  assert.equal(state().published.windowRules.length, 2);
  assert.equal(state().windowRuleCalls.length, 1);
  emit("template-event", { name: "window.rules.set", payload: "not-an-array" });
  assert.equal(state().windowRuleCalls.length, 1);
});

test("template quality tier event validates, persists and publishes", () => {
  const { emit, state } = makeContext();
  assert.equal(state().published.quality, "full");
  emit("template-event", { name: "ui.quality.set", payload: "balanced" });
  assert.equal(state().published.quality, "balanced");
  assert.equal(state().saved.quality, "balanced");
  emit("template-event", { name: "ui.quality.set", payload: { quality: "minimal" } });
  assert.equal(state().published.quality, "minimal");
  emit("template-event", { name: "ui.quality.set", payload: "ultra" });
  assert.equal(state().published.quality, "minimal");
  const restored = makeContext({ quality: "balanced" });
  assert.equal(restored.state().published.quality, "balanced");
});

test("template workspace events switch, sync and relayout", () => {
  const { emit, state } = makeContext();
  emit("template-event", { name: "workspace.set", payload: { index: 2 } });
  assert.deepEqual(state().workspaceCalls, [2]);
  assert.equal(state().resolvedWorkspace, 2);
  const before = state().relayoutCalls;
  emit("template-event", { name: "workspace.sync", payload: 3 });
  assert.equal(state().relayoutCalls, before + 1);
  emit("template-event", { name: "workspace.sync", payload: 3 });
  assert.equal(state().relayoutCalls, before + 1);
});

test("workspace layout policy persists and restores per workspace", () => {
  const ctx = makeContext();
  const output = {
    name: "eDP-1",
    active: true,
    w: 1000,
    h: 600,
    usableX: 0,
    usableY: 40,
    usableW: 1000,
    usableH: 600,
  };

  ctx.emit("template-event", { name: "layout.set", payload: { mode: "master", gap: 20 } });
  assert.equal(ctx.state().published.layout.mode, "master");
  assert.equal(ctx.state().published.layout.gap, 20);
  assert.equal(ctx.state().published.workspace, 0);
  assert.equal(ctx.state().published.workspaceLayouts["0"].mode, "master");

  const windows0 = [
    { id: 1, workspace: 0, x: 0, y: 40, w: 100, h: 100, output: "eDP-1" },
    { id: 2, workspace: 0, x: 0, y: 40, w: 100, h: 100, output: "eDP-1" },
  ];
  const placements0 = plain(ctx.context.__misty_on_layout(windows0, output, [output]));
  assert.ok(placements0.some((entry) => entry.x > 0));

  ctx.emit("template-event", { name: "workspace.set", payload: { index: 2 } });
  assert.equal(ctx.state().published.workspace, 2);
  assert.equal(ctx.state().published.layout.mode, "columns");
  assert.equal(ctx.state().published.layout.gap, 12);

  ctx.emit("template-event", { name: "layout.set", payload: { mode: "grid", gap: 4 } });
  assert.equal(ctx.state().published.layout.mode, "grid");
  assert.equal(ctx.state().published.workspaceLayouts["2"].mode, "grid");

  ctx.emit("template-event", { name: "workspace.set", payload: { index: 0 } });
  assert.equal(ctx.state().published.layout.mode, "master");
  assert.equal(ctx.state().published.layout.gap, 20);

  const restored = makeContext(ctx.state().saved);
  const layouts = restored.state().published.workspaceLayouts;
  assert.equal(layouts["0"].mode, "master");
  assert.equal(layouts["0"].gap, 20);
  assert.equal(layouts["2"].mode, "grid");
  assert.equal(layouts["2"].gap, 4);
});

test("layout hides windows that belong to other workspaces", () => {
  const { context, emit } = makeContext();
  emit("template-event", { name: "workspace.set", payload: 2 });
  const output = {
    name: "eDP-1",
    active: true,
    w: 1920,
    h: 1080,
    usableX: 0,
    usableY: 40,
    usableW: 1920,
    usableH: 1040,
  };
  const windows = [
    { id: 1, workspace: 0, x: 0, y: 40, w: 100, h: 100, output: "eDP-1" },
    { id: 2, workspace: 2, x: 0, y: 40, w: 100, h: 100, output: "eDP-1" },
    { id: 3, workspace: null, x: 0, y: 40, w: 100, h: 100, output: "eDP-1" },
  ];
  const placements = plain(context.__misty_on_layout(windows, output, [output]));
  const byId = new Map(placements.map((p) => [p.id, p]));
  assert.equal(byId.get(1).hidden, true);
  assert.equal(byId.get(2).hidden, undefined);
  assert.equal(byId.get(3).hidden, undefined);
  assert.deepEqual(byId.get(2), { id: 2, x: 0, y: 0, w: 954, h: 1080, output: "eDP-1" });
  assert.deepEqual(byId.get(3), { id: 3, x: 966, y: 0, w: 954, h: 1080, output: "eDP-1" });
});

test("layout treats Core workspace getter as the source of truth", () => {
  const { context, setCoreWorkspace } = makeContext();
  setCoreWorkspace(4);
  const output = {
    name: "eDP-1",
    active: true,
    w: 1920,
    h: 1080,
    usableX: 0,
    usableY: 40,
    usableW: 1920,
    usableH: 1040,
  };
  const windows = [
    { id: 1, workspace: 0, x: 0, y: 40, w: 100, h: 100, output: "eDP-1" },
    { id: 2, workspace: 4, x: 0, y: 40, w: 100, h: 100, output: "eDP-1" },
  ];
  const placements = plain(context.__misty_on_layout(windows, output, [output]));
  const byId = new Map(placements.map((p) => [p.id, p]));
  assert.equal(byId.get(1).hidden, true);
  assert.equal(byId.get(2).hidden, undefined);
});

test("state-changed workspace event syncs template workspace without extra relayout", () => {
  const { emit, state } = makeContext();
  const before = state().relayoutCalls;
  emit("state-changed", { type: "state-changed", workspace: 2, domains: ["workspace"] });
  assert.equal(state().relayoutCalls, before);
});

test("new windows are assigned to the current workspace after settling", async () => {
  const ctx = makeContext();
  ctx.emit("template-event", { name: "workspace.set", payload: { index: 3 } });
  ctx.setWindows([{ id: 7, title: "foot", appId: "foot", cmd: "foot", workspace: null }]);
  ctx.emit("window-opened", { id: 7 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(plain(ctx.state().windowFlagsCalls), [[7, { workspace: 3 }]]);
  assert.equal(ctx.state().resolvedWorkspace, 3);
});

test("window rules that set workspace opt out of default assignment", async () => {
  const ctx = makeContext();
  ctx.emit("template-event", {
    name: "window.rules.set",
    payload: [{ appId: "pavucontrol", workspace: 4 }],
  });
  ctx.setWindows([
    { id: 8, title: "Volume", appId: "pavucontrol", cmd: "pavucontrol", workspace: null },
  ]);
  ctx.emit("window-opened", { id: 8 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(ctx.state().windowFlagsCalls.length, 0);
});
