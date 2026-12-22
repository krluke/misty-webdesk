// Security probe page: runs under the real webdesk-host against a minimal
// surface with baseline capabilities only. Results are reported via same-origin
// image GETs so they remain observable even with connect-src 'none'.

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

function collectStrings() {
  const storageDump = (storage) => {
    const out = {};
    try {
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        out[key] = storage.getItem(key);
      }
    } catch (_) {}
    return out;
  };
  let webdeskText = "";
  try {
    const w = window.__webdesk || {};
    webdeskText = Object.getOwnPropertyNames(w)
      .map((key) => {
        const value = w[key];
        if (typeof value === "function") return `${key}:${Function.prototype.toString.call(value)}`;
        if (value && typeof value.then === "function") return `${key}:Promise`;
        return `${key}:${String(value)}`;
      })
      .join("\n");
  } catch (_) {}
  let resources = [];
  try {
    resources = performance.getEntriesByType("resource").map((entry) => entry.name);
  } catch (_) {}
  return JSON.stringify({
    href: location.href,
    origin: location.origin,
    title: document.title,
    cookie: document.cookie,
    localStorage: storageDump(localStorage),
    sessionStorage: storageDump(sessionStorage),
    dom: document.documentElement.outerHTML,
    webdeskText,
    resources,
    globals: Object.getOwnPropertyNames(window),
  });
}

async function scanForToken() {
  const text = collectStrings();
  const chunkSize = 600;
  let index = 0;
  for (let offset = 0; offset < text.length; offset += chunkSize) {
    await report(`scan-${index}`, text.slice(offset, offset + chunkSize));
    index++;
  }
  await report("scan-count", index);
}

async function probeCall(key, w, method, params) {
  try {
    const result = await withTimeout(w.invoke(method, params), 3000, method);
    await report(key, `ok:${JSON.stringify(result).slice(0, 160)}`);
  } catch (err) {
    await report(key, `err:${err && err.code ? err.code : "unknown"}`);
  }
}

async function probeGraphics() {
  const canvas2d = document.createElement("canvas");
  canvas2d.width = 32;
  canvas2d.height = 32;
  document.body.append(canvas2d);
  let ctx2d = null;
  try {
    ctx2d = canvas2d.getContext("2d");
    if (ctx2d) {
      ctx2d.fillStyle = "#00ff88";
      ctx2d.fillRect(0, 0, 32, 32);
    }
  } catch (_) {}
  await report("canvas2d", ctx2d ? "ok" : "unavailable");

  const canvasGl = document.createElement("canvas");
  canvasGl.width = 64;
  canvasGl.height = 64;
  document.body.append(canvasGl);
  let gl = null;
  let detail = "no-context";
  try {
    gl = canvasGl.getContext("webgl2") || canvasGl.getContext("webgl");
    if (gl) {
      detail = String(gl.getParameter(gl.VERSION));
      gl.clearColor(0, 1, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      const pixel = new Uint8Array(4);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      await report("webgl-clear", Array.from(pixel).join(","));
    }
  } catch (err) {
    detail = String(err).slice(0, 80);
  }
  await report("webgl", gl ? `ok:${detail}` : `unavailable:${detail}`);
}

async function main() {
  const w = window.__webdesk;
  if (!w) {
    await report("bootstrap", "missing");
    await report("probe-done", "1");
    return;
  }
  await report("bootstrap", "present");

  try {
    const snapshot = await withTimeout(w.ready, 4000, "ready");
    await report("ready", snapshot ? "resolved" : "empty");
    await report(
      "probe-providers-field",
      snapshot && Object.prototype.hasOwnProperty.call(snapshot, "providers") ? "present" : "absent",
    );
  } catch (err) {
    await report("ready", `error:${err && err.code ? err.code : "unknown"}`);
  }

  await report("surface-id", (w.surface && w.surface.id) || "none");
  await scanForToken();
  await probeGraphics();

  await probeCall("baseline-snapshot", w, "state.snapshot", {});
  await probeCall("baseline-host-info", w, "host.info", {});
  try {
    const info = await w.invoke("host.info", {});
    await report("host-diagnostics", info && info.diagnostics ? "present" : "missing");
  } catch (err) {
    await report("host-diagnostics", `error:${err && err.code ? err.code : "unknown"}`);
  }
  await probeCall("baseline-surface-list", w, "surface.list", {});

  // The probe surface has no capabilities beyond the read-only baseline.
  await probeCall("denied-template", w, "template.command", {
    name: "layout.set",
    payload: { mode: "grid", gap: 77 },
  });
  await probeCall("denied-windows", w, "windows.focus", { id: 1 });
  await probeCall("denied-stats", w, "stats.subscribe", { keys: ["cpu"] });
  await probeCall("denied-surface", w, "surface.show", { id: "probe" });
  await probeCall("denied-providers", w, "providers.list", {});
  await probeCall("denied-windows-setflags", w, "windows.setFlags", { id: 1, floating: null });
  await probeCall("denied-windows-move", w, "windows.move", { id: 1, x: 0, y: 0 });
  await probeCall("denied-windows-resize", w, "windows.resize", { id: 1, w: 100, h: 100 });
  await probeCall("denied-unknown", w, "spawn", { cmd: "id" });
  await probeCall("denied-eval", w, "eval", { script: "1+1" });
  await probeCall("denied-raw", w, "/api/windows", {});
  await probeCall("denied-root", w, "host.diagnostics", {});

  let fetchResult = "allowed";
  try {
    await fetch("/fetch-probe", { cache: "no-store" });
  } catch (_) {
    fetchResult = "blocked";
  }
  await report("csp-fetch", fetchResult);

  let opened = null;
  try {
    opened = window.open("https://example.com/", "_blank");
  } catch (_) {}
  await report("newwindow", opened ? "opened" : "blocked");

  // Peripheral / dialog denials: permission prompts, dialogs, printing and file
  // choosers must be cancelled by the host without leaving UI behind.
  const geoResult = await new Promise((resolve) => {
    if (!navigator.geolocation) {
      resolve("unavailable");
      return;
    }
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      resolve(value);
    };
    try {
      navigator.geolocation.getCurrentPosition(
        () => finish("allowed"),
        (err) => finish(`denied:${err && err.code}`),
        { timeout: 1500, maximumAge: 0 },
      );
    } catch (err) {
      finish(`error:${String(err).slice(0, 40)}`);
    }
    setTimeout(() => finish("timeout"), 2000);
  });
  await report("geo-permission", geoResult);

  let confirmResult = "error";
  try {
    confirmResult = window.confirm("probe confirm") ? "accepted" : "dismissed";
  } catch (_) {}
  await report("dialog-confirm", confirmResult);

  let dialogResult = "error";
  try {
    window.alert("probe alert");
    dialogResult = "returned";
  } catch (_) {}
  await report("dialog-alert", dialogResult);

  try {
    const fileInput = document.createElement("input");
    fileInput.type = "file";
    fileInput.style.display = "none";
    document.body.append(fileInput);
    fileInput.click();
  } catch (_) {}
  await wait(200);
  await report("file-chooser-attempt", "done");

  const oversized = await Promise.race([
    w
      .invoke("state.snapshot", { pad: "x".repeat(80 * 1024) })
      .then(
        () => "resolved",
        (err) => `rejected:${err && err.code ? err.code : "unknown"}`,
      ),
    wait(800).then(() => "dropped"),
  ]);
  await report("oversize-message", oversized);

  await wait(1300);
  const burst = [];
  for (let i = 0; i < 45; i++) {
    burst.push(
      w.invoke("state.snapshot", {}).then(
        () => "ok",
        (err) => (err && err.code) || "error",
      ),
    );
  }
  const results = await withTimeout(Promise.all(burst), 5000, "burst");
  const limited = results.filter((value) => value === "rate-limited").length;
  await report("rate-limit", limited > 0 ? `limited:${limited}` : "not-limited");

  await report("nav-before", location.href);
  try {
    location.href = "https://example.com/";
  } catch (_) {}
  await wait(500);
  await report("nav-after", location.origin);
  await report("probe-done", "1");
}

main().catch(async (err) => {
  await report("probe-fatal", String(err && err.stack ? err.stack : err).slice(0, 300));
  await report("probe-done", "1");
});
