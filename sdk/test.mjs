import test from "node:test";
import assert from "node:assert/strict";
import { createMockWebdesk, createWebdesk } from "./misty-webdesk-sdk.js";

test("mock webdesk exposes snapshot, layout commands, and workspace changes", async () => {
  const w = createMockWebdesk({ surface: "panel" });
  await w.ready;
  const initial = w.snapshot();
  assert.equal(initial.template.state.layout.mode, "columns");
  assert.equal(initial.workspaces.active, 0);

  const updates = [];
  const off = w.onState((s) => updates.push(s));

  await w.template.command("layout.cycle");
  assert.equal(w.snapshot().template.state.layout.mode, "grid");

  await w.template.command("layout.set", { mode: "master", gap: 24 });
  assert.equal(w.snapshot().template.state.layout.mode, "master");
  assert.equal(w.snapshot().template.state.layout.gap, 24);

  await w.workspace.activate(2);
  assert.equal(w.snapshot().workspaces.active, 2);

  await w.windows.focus(2);
  assert.equal(w.snapshot().windows.find((win) => win.id === 2).active, true);

  assert.ok(updates.length >= 4);
  off();
});

test("unknown mock invocations return an ok response", async () => {
  const w = createMockWebdesk({ surface: "overlay" });
  await w.ready;
  assert.deepEqual(await w.invoke("stats.subscribe", { keys: ["cpu"] }), { ok: true });
  assert.deepEqual(await w.stats.get(), w.stats.snapshot());
  assert.equal(w.currentSurface().id, "overlay");
});

test("providers expose list/get/snapshot through SDK and mock", async () => {
  const w = createMockWebdesk({ surface: "panel" });
  await w.ready;
  const list = await w.providers.list();
  assert.ok(list.some((entry) => entry.id === "loadavg"));
  const load = await w.providers.get("loadavg");
  assert.equal(load.status, "ok");
  assert.equal(w.providers.snapshot().loadavg.kind, "file");
  await assert.rejects(() => w.providers.get("missing"));
});

test("host diagnostics are available through SDK and mock", async () => {
  const w = createMockWebdesk({ surface: "panel" });
  await w.ready;
  const diagnostics = await w.host.diagnostics();
  assert.equal(typeof diagnostics.uptimeSeconds, "number");
  assert.equal(diagnostics.totalWebProcessTerminations, 0);
  assert.equal(diagnostics.lastWebProcessTermination, null);
  const info = await w.host.info();
  assert.equal(info.diagnostics.totalWebProcessTerminations, 0);
});

test("window management commands update mock window flags and geometry", async () => {
  const w = createMockWebdesk({ surface: "overlay" });
  await w.ready;
  const updates = [];
  const off = w.onState((s) => updates.push(s));

  await w.windows.setFlags(1, {
    floating: { x: 100, y: 120, w: 500, h: 300 },
    alwaysOnTop: true,
  });
  let win = w.snapshot().windows.find((entry) => entry.id === 1);
  assert.deepEqual(win.floating, { x: 100, y: 120, w: 500, h: 300 });
  assert.equal(win.x, 100);
  assert.equal(win.y, 120);
  assert.equal(win.w, 500);
  assert.equal(win.h, 300);
  assert.equal(win.alwaysOnTop, true);

  await w.windows.move(1, 40, 50);
  win = w.snapshot().windows.find((entry) => entry.id === 1);
  assert.deepEqual(win.floating, { x: 40, y: 50, w: 500, h: 300 });
  assert.equal(win.x, 40);
  assert.equal(win.y, 50);

  await w.windows.resize(1, 640, 360);
  win = w.snapshot().windows.find((entry) => entry.id === 1);
  assert.deepEqual(win.floating, { x: 40, y: 50, w: 640, h: 360 });
  assert.equal(win.w, 640);
  assert.equal(win.h, 360);

  await w.windows.setFlags(1, { floating: null, minimized: true });
  win = w.snapshot().windows.find((entry) => entry.id === 1);
  assert.equal(win.floating, null);
  assert.equal(win.minimized, true);

  await w.windows.moveToWorkspace(1, 3);
  win = w.snapshot().windows.find((entry) => entry.id === 1);
  assert.equal(win.workspace, 3);

  await assert.rejects(() => w.windows.setFlags(1, { bogus: true }));
  await assert.rejects(() => w.windows.setFlags(1, { floating: { x: 0, y: 0, w: 0, h: 10 } }));
  await assert.rejects(() => w.windows.move(999, 0, 0));
  await assert.rejects(() => w.windows.resize(1, 0, 10));
  assert.ok(updates.length >= 5);
  off();
});

test("mock restores layout per workspace and publishes workspaceLayouts", async () => {
  const w = createMockWebdesk({ surface: "panel" });
  await w.ready;
  await w.template.command("layout.set", { mode: "master", gap: 20 });
  assert.equal(w.snapshot().template.state.layout.mode, "master");
  assert.equal(w.snapshot().template.state.workspaceLayouts["0"].gap, 20);
  await w.workspace.activate(2);
  assert.equal(w.snapshot().template.state.workspace, 2);
  assert.equal(w.snapshot().template.state.layout.mode, "columns");
  assert.equal(w.snapshot().template.state.layout.gap, 12);
  await w.template.command("layout.set", { mode: "grid", gap: 4 });
  await w.workspace.activate(0);
  assert.equal(w.snapshot().template.state.layout.mode, "master");
  assert.equal(w.snapshot().template.state.layout.gap, 20);
});

test("mock emits lightweight stats, providers, and surface visibility events", async () => {
  const w = createMockWebdesk({ surface: "overlay" });
  await w.ready;
  const stats = [];
  const providers = [];
  const visibility = [];
  w.onStats((value) => stats.push(value));
  w.onProviders((value) => providers.push(value));
  w.onVisibility((value) => visibility.push(value.visible));
  assert.equal(visibility[0], false);

  await w.stats.subscribe(["cpu"]);
  await w.providers.list();
  await w.surface.show("overlay");
  await w.surface.hide("overlay");
  await new Promise((resolve) => setTimeout(resolve, 10));

  assert.ok(stats.length >= 2);
  assert.ok(providers.length >= 2);
  assert.deepEqual(visibility, [false, true, false]);
});

test("SDK wrapper merges partial events and notifies dedicated listeners", async () => {
  const handlers = new Map();
  const bootstrap = {
    version: 1,
    surface: { id: "panel", output: "eDP-1", layer: "top", width: 100, height: 40, scale: 1, visible: true },
    ready: Promise.resolve({
      stats: { cpu: { usage: 0.1 } },
      providers: {},
      template: { state: {} },
    }),
    invoke: async () => ({ ok: true }),
    on(event, cb) {
      if (!handlers.has(event)) handlers.set(event, new Set());
      handlers.get(event).add(cb);
      return () => handlers.get(event)?.delete(cb);
    },
  };
  const emit = (event, payload) => handlers.get(event)?.forEach((cb) => cb(payload));
  const w = createWebdesk(bootstrap);
  await w.ready;
  const statsSeen = [];
  const providersSeen = [];
  const visibilitySeen = [];
  const statesSeen = [];
  const templateSeen = [];
  w.onStats((value) => statsSeen.push(value));
  w.onProviders((value) => providersSeen.push(value));
  w.onVisibility((value) => visibilitySeen.push(value.visible));
  w.onState((value) => statesSeen.push(value));
  w.onTemplateState((value) => templateSeen.push(value));
  assert.equal(statsSeen.length, 1);

  emit("stats.reset", { cpu: { usage: 0.4 } });
  assert.equal(w.stats.snapshot().cpu.usage, 0.4);
  assert.equal(w.snapshot().stats.cpu.usage, 0.4);
  emit("providers.reset", { loadavg: { id: "loadavg", status: "ok", value: "0.1" } });
  assert.equal(w.providers.snapshot().loadavg.status, "ok");
  emit("surface.visibility", { visible: false });
  assert.equal(w.currentSurface().visible, false);
  emit("template.state", { template: "webdesk", revision: 7, state: { marker: 1 }, hostTimeMs: 123 });
  assert.equal(w.snapshot().template.revision, 7);
  assert.equal(w.snapshot().template.state.marker, 1);
  assert.equal(templateSeen.at(-1).hostTimeMs, 123);
  assert.equal(statesSeen.length, 1);

  assert.equal(statsSeen.at(-1).cpu.usage, 0.4);
  assert.equal(providersSeen.at(-1).loadavg.status, "ok");
  assert.deepEqual(visibilitySeen, [true, false]);
  assert.equal(statesSeen.length, 1);
  assert.deepEqual(await w.surface.setKeyboard("panel", "exclusive"), { ok: true });
  assert.deepEqual(await w.surface.setInput("panel", "none"), { ok: true });
});
