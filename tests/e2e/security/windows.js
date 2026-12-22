// windows.* probe: verifies parameter validation and missing-window behavior
// for the capability-gated window management commands.

const report = (key, value) =>
  new Promise((resolve) => {
    const img = new Image();
    img.onload = img.onerror = () => resolve();
    img.src = `/report?key=${encodeURIComponent(key)}&value=${encodeURIComponent(String(value))}`;
  });

async function main() {
  const w = window.__webdesk;
  if (!w) {
    await report("windows-done", "1");
    return;
  }
  await w.ready;
  await report("windows-surface-id", (w.surface && w.surface.id) || "none");
  const call = async (key, method, params) => {
    try {
      const result = await w.invoke(method, params);
      await report(key, `ok:${JSON.stringify(result).slice(0, 80)}`);
    } catch (err) {
      await report(key, `err:${err && err.code ? err.code : "unknown"}`);
    }
  };
  await call("windows-setflags-invalid", "windows.setFlags", { id: 1, bogus: true });
  await call("windows-setflags-invalid-rect", "windows.setFlags", {
    id: 1,
    floating: { x: 0, y: 0, w: 0, h: 10 },
  });
  await call("windows-setflags-missing", "windows.setFlags", { id: 424242, minimized: true });
  await call("windows-move-missing", "windows.move", { id: 424242, x: 10, y: 10 });
  await call("windows-resize-missing", "windows.resize", { id: 424242, w: 100, h: 100 });
  await call("windows-resize-invalid", "windows.resize", { id: 1, w: 0, h: 10 });
  await call("windows-move-unknown-param", "windows.move", { id: 1, x: 10, y: 10, z: 3 });
  await report("windows-done", "1");
}

main().catch(async (err) => {
  await report("windows-fatal", String(err && err.stack ? err.stack : err).slice(0, 300));
  await report("windows-done", "1");
});
