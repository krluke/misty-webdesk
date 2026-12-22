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
