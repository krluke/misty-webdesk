import test from "node:test";
import assert from "node:assert/strict";
import { createMockWebdesk } from "./misty-webdesk-sdk.js";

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
