// Surface lifecycle probe: verifies hiddenCacheMs cache reuse, surface.visibility
// events, and cache expiry/recreation after the TTL.

const report = (key, value) =>
  new Promise((resolve) => {
    const img = new Image();
    img.onload = img.onerror = () => resolve();
    img.src = `/report?key=${encodeURIComponent(key)}&value=${encodeURIComponent(String(value))}`;
  });

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function findSurface(diagnostics, id) {
  if (!diagnostics || !Array.isArray(diagnostics.surfaces)) return null;
  return diagnostics.surfaces.find((entry) => entry && entry.id === id) || null;
}

async function main() {
  const w = window.__webdesk;
  if (!w) {
    await report("surface-probe-done", "1");
    return;
  }
  const phase = localStorage.getItem("surface-probe-phase");
  if (phase === "expire") {
    // Recreated after the hidden cache expired; confirm the event stream works again.
    let visibleEvents = [];
    const off = w.on("surface.visibility", (event) => {
      if (event && event.visible === false) visibleEvents.push("hidden");
      if (event && event.visible === true) visibleEvents.push("visible");
    });
    await w.ready;
    await wait(100);
    off();
    localStorage.setItem("surface-probe-phase", "done");
    await report("surface-probe-recreated", "1");
    await report("surface-probe-done", "1");
    return;
  }

  let visibilityEvents = [];
  const off = w.on("surface.visibility", (event) => {
    if (event && event.visible === false) visibilityEvents.push("hidden");
    if (event && event.visible === true) visibilityEvents.push("visible");
  });
  await w.ready;
  const before = await w.invoke("host.diagnostics", {});
  const beforeCount = before && typeof before.views === "number" ? before.views : -1;

  await w.invoke("surface.hide", { id: "surface-probe" });
  await wait(120);
  const hiddenDiagnostics = await w.invoke("host.diagnostics", {});
  const hiddenEntry = findSurface(hiddenDiagnostics, "surface-probe");
  const hiddenCount =
    hiddenDiagnostics && typeof hiddenDiagnostics.views === "number" ? hiddenDiagnostics.views : -1;
  await report("surface-cache-hidden-flag", hiddenEntry ? String(hiddenEntry.hidden) : "missing");
  await report("surface-cache-reuses-view", hiddenCount === beforeCount ? "yes" : "no");

  await w.invoke("surface.show", { id: "surface-probe" });
  await wait(120);
  const shownDiagnostics = await w.invoke("host.diagnostics", {});
  const shownEntry = findSurface(shownDiagnostics, "surface-probe");
  await report("surface-cache-shown-flag", shownEntry ? String(shownEntry.hidden) : "missing");
  off();
  await report("surface-visibility-events", visibilityEvents.join(","));

  // Hand off to providers.js: hide without releasing the view yet; the cache
  // expiry timer will destroy it, and providers.js will show it again.
  localStorage.setItem("surface-probe-phase", "expire");
  await w.invoke("surface.hide", { id: "surface-probe" });
  await report("surface-probe-hidden", "1");
}

main().catch(async (err) => {
  await report("surface-probe-fatal", String(err && err.stack ? err.stack : err).slice(0, 300));
  await report("surface-probe-done", "1");
});
