// Providers probe: verifies manifest-declared file/command providers, RPC
// gating, and state.reset pushes for a surface with the "providers" capability.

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

async function waitProvider(w, id) {
  for (let i = 0; i < 80; i++) {
    try {
      const provider = await w.invoke("providers.get", { id });
      if (provider && provider.status !== "pending") return provider;
    } catch (_) {}
    await wait(100);
  }
  return null;
}

async function main() {
  const w = window.__webdesk;
  if (!w) {
    await report("providers-done", "1");
    return;
  }
  let pushed = false;
  const off = w.on("state.reset", (snap) => {
    if (snap && snap.providers && Object.keys(snap.providers).length > 0) pushed = true;
  });
  await withTimeout(w.ready, 4000, "ready");
  await report("providers-surface-id", (w.surface && w.surface.id) || "none");

  const file = await waitProvider(w, "test-file");
  await report("provider-file-status", file ? file.status : "missing");
  await report(
    "provider-file-value",
    file && typeof file.value === "string" ? file.value.trim().split(/\s+/)[0] : "none",
  );
  const echo = await waitProvider(w, "test-echo");
  await report("provider-echo-status", echo ? echo.status : "missing");
  await report("provider-echo-value", echo ? JSON.stringify(echo.value) : "none");

  const list = await w.invoke("providers.list", {});
  await report("provider-list-count", Array.isArray(list) ? list.length : -1);
  try {
    const diagnostics = await w.invoke("host.diagnostics", {});
    await report(
      "host-diagnostics-rpc",
      diagnostics && typeof diagnostics.totalWebProcessTerminations === "number"
        ? "present"
        : "missing",
    );
  } catch (err) {
    await report("host-diagnostics-rpc", `error:${err && err.code ? err.code : "unknown"}`);
  }
  try {
    await w.invoke("providers.get", { id: "missing" });
    await report("provider-missing", "allowed");
  } catch (err) {
    await report("provider-missing", (err && err.code) || "error");
  }
  try {
    await w.invoke("providers.get", {});
    await report("provider-invalid", "allowed");
  } catch (err) {
    await report("provider-invalid", (err && err.code) || "error");
  }

  await wait(1400);
  off();
  await report("provider-state-push", pushed ? "present" : "absent");
  await checkSurfaceCacheExpiry(w);
  await report("providers-done", "1");
}

async function checkSurfaceCacheExpiry(w) {
  // Wait for surface.js to hide itself (and mark the shared phase).
  for (let i = 0; i < 80; i++) {
    if (localStorage.getItem("surface-probe-phase") === "expire") break;
    await wait(100);
  }
  if (localStorage.getItem("surface-probe-phase") !== "expire") {
    await report("surface-cache-expiry", "timeout");
    return;
  }
  // hiddenCacheMs is 800ms in manifest.json; wait past it plus margin.
  await wait(1600);
  const afterExpiry = await w.invoke("host.diagnostics", {});
  const expiredEntry = findSurface(afterExpiry, "surface-probe");
  await report("surface-cache-expired", expiredEntry ? "still-present" : "removed");

  await w.invoke("surface.show", { id: "surface-probe" });
  let recreated = false;
  for (let i = 0; i < 80; i++) {
    await wait(100);
    const restored = await w.invoke("host.diagnostics", {});
    const entry = findSurface(restored, "surface-probe");
    if (entry && !entry.hidden) {
      recreated = true;
      break;
    }
  }
  await report("surface-cache-recreated", recreated ? "yes" : "no");
  for (let i = 0; i < 80; i++) {
    if (localStorage.getItem("surface-probe-phase") === "done") break;
    await wait(100);
  }
}

function findSurface(diagnostics, id) {
  if (!diagnostics || !Array.isArray(diagnostics.surfaces)) return null;
  return diagnostics.surfaces.find((entry) => entry && entry.id === id) || null;
}

main().catch(async (err) => {
  await report("providers-fatal", String(err && err.stack ? err.stack : err).slice(0, 300));
  await report("providers-done", "1");
});
