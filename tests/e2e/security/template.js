// Allowed-capability probe: only the "template" capability is granted. This
// verifies that an allowed command actually reaches the active Template and
// that invalid parameters are rejected without touching bridge state.

const report = (key, value) =>
  new Promise((resolve) => {
    const img = new Image();
    img.onload = img.onerror = () => resolve();
    img.src = `/report?key=${encodeURIComponent(key)}&value=${encodeURIComponent(String(value))}`;
  });

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function withTimeout(promise, ms, label) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject({ code: `timeout:${label}` }), ms)),
  ]);
}

async function call(key, w, method, params) {
  try {
    const result = await withTimeout(w.invoke(method, params), 3000, method);
    await report(key, `ok:${JSON.stringify(result).slice(0, 120)}`);
  } catch (err) {
    await report(key, `err:${err && err.code ? err.code : "unknown"}`);
  }
}

async function main() {
  const w = window.__webdesk;
  if (!w) {
    await report("template-bootstrap", "missing");
    await report("template-done", "1");
    return;
  }
  await report("template-bootstrap", "present");
  await withTimeout(w.ready, 4000, "ready");
  await report("template-surface-id", (w.surface && w.surface.id) || "none");
  await call("allowed-template", w, "template.command", {
    name: "layout.set",
    payload: { mode: "master", gap: 31 },
  });
  await call("template-invalid-empty-name", w, "template.command", { name: "", payload: null });
  await call("template-denied-windows", w, "windows.focus", { id: 1 });
  await call("template-denied-stats", w, "stats.subscribe", { keys: ["cpu"] });
  await wait(100);
  await report("template-done", "1");
}

main().catch(async (err) => {
  await report("template-fatal", String(err && err.stack ? err.stack : err).slice(0, 300));
  await report("template-done", "1");
});
