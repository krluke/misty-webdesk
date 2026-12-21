#!/usr/bin/env node
// Browser mock preview + auto-reload dev server for the reference WebDesk UI.
// No external dependencies: serves templates/webdesk/ui/webdesk, injects a
// tiny reload client into HTML, and watches the UI files for changes.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const UI_ROOT = path.join(ROOT, "templates/webdesk/ui/webdesk");
const SDK_SRC = path.join(ROOT, "sdk/misty-webdesk-sdk.js");
const SDK_DST = path.join(UI_ROOT, "sdk.js");

const args = process.argv.slice(2);
let host = "127.0.0.1";
let port = 5173;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--host" && args[i + 1]) host = args[++i];
  else if (args[i] === "--port" && args[i + 1]) port = Number(args[++i]) || 5173;
  else if (args[i] === "--help" || args[i] === "-h") {
    console.log("usage: node scripts/dev-server.mjs [--host 127.0.0.1] [--port 5173]");
    process.exit(0);
  }
}

// Keep the template copy of the SDK in sync before serving.
try {
  if (fs.existsSync(SDK_SRC) && fs.existsSync(SDK_DST)) {
    const src = fs.readFileSync(SDK_SRC);
    const dst = fs.readFileSync(SDK_DST);
    if (!src.equals(dst)) {
      fs.writeFileSync(SDK_DST, src);
      console.log("dev-server: synced sdk.js into reference template");
    }
  }
} catch (err) {
  console.warn("dev-server: sdk sync skipped:", err.message);
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".txt": "text/plain; charset=utf-8",
};

const clients = new Set();

function listFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) listFiles(full, out);
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function fingerprint() {
  const files = listFiles(UI_ROOT).sort();
  return files
    .map((file) => {
      try {
        const st = fs.statSync(file);
        return `${path.relative(UI_ROOT, file)}:${st.mtimeMs}:${st.size}`;
      } catch {
        return `${file}:missing`;
      }
    })
    .join("|");
}

let lastFingerprint = fingerprint();
setInterval(() => {
  const next = fingerprint();
  if (next === lastFingerprint) return;
  lastFingerprint = next;
  for (const res of clients) {
    try {
      res.write("data: reload\n\n");
    } catch {
      clients.delete(res);
    }
  }
}, 300).unref();

function injectReload(html) {
  const script = `<script>
(function () {
  try {
    const es = new EventSource("/__dev/reload");
    es.onmessage = function (ev) { if (ev.data === "reload") location.reload(); };
  } catch (_) {}
})();
</script>`;
  return html.includes("</body>") ? html.replace("</body>", `${script}\n</body>`) : script + html;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || "/", `http://${host}:${port}`);
  if (url.pathname === "/__dev/reload") {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    res.write(": connected\n\n");
    clients.add(res);
    req.on("close", () => clients.delete(res));
    return;
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { "Content-Type": "text/plain" });
    res.end("method not allowed");
    return;
  }
  let rel = decodeURIComponent(url.pathname);
  if (rel === "/") rel = "/index.html";
  const full = path.resolve(UI_ROOT, `.${rel}`);
  if (!full.startsWith(UI_ROOT + path.sep) && full !== UI_ROOT) {
    res.writeHead(403, { "Content-Type": "text/plain" });
    res.end("forbidden");
    return;
  }
  if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("not found");
    return;
  }
  const ext = path.extname(full).toLowerCase();
  const type = MIME[ext] || "application/octet-stream";
  let body = fs.readFileSync(full);
  if (type.startsWith("text/html")) {
    body = Buffer.from(injectReload(body.toString("utf8")));
  }
  res.writeHead(200, {
    "Content-Type": type,
    "Content-Length": body.length,
    "Cache-Control": "no-cache",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(req.method === "HEAD" ? undefined : body);
});

server.listen(port, host, () => {
  console.log(`WebDesk mock preview: http://${host}:${port}/?surface=panel`);
  console.log(`WebDesk overlay preview: http://${host}:${port}/?surface=overlay`);
  console.log(`serving ${path.relative(ROOT, UI_ROOT)} (no host bootstrap -> mock provider)`);
});

function shutdown() {
  for (const res of clients) res.end();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
