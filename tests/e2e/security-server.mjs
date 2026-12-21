#!/usr/bin/env node
// Minimal loopback static server + report receiver for the security E2E probe.
// It serves only tests/e2e/security and records reports as JSON lines.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DIR = path.join(ROOT, "tests/e2e/security");

const args = process.argv.slice(2);
let port = 0;
let reportFile = "";
let requestFile = "";
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--port" && args[i + 1]) port = Number(args[++i]);
  else if (args[i] === "--report" && args[i + 1]) reportFile = args[++i];
  else if (args[i] === "--requests" && args[i + 1]) requestFile = args[++i];
  else if (args[i] === "--help" || args[i] === "-h") {
    console.log(
      "usage: node tests/e2e/security-server.mjs --port N --report FILE --requests FILE",
    );
    process.exit(0);
  }
}
if (!port || !reportFile || !requestFile) {
  console.error("port, report, and requests paths are required");
  process.exit(2);
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".css": "text/css; charset=utf-8",
};

const PIXEL = Buffer.from(
  "R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==",
  "base64",
);

function logRequest(pathname) {
  try {
    fs.appendFileSync(requestFile, `${pathname}\n`);
  } catch (_) {}
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  logRequest(url.pathname);

  if (url.pathname === "/report") {
    const key = url.searchParams.get("key") || "";
    const value = url.searchParams.get("value") || "";
    try {
      fs.appendFileSync(reportFile, `${JSON.stringify({ key, value })}\n`);
    } catch (_) {}
    res.writeHead(200, {
      "Content-Type": "image/gif",
      "Content-Length": PIXEL.length,
      "Cache-Control": "no-store",
    });
    res.end(PIXEL);
    return;
  }
  if (url.pathname === "/fetch-probe") {
    res.writeHead(204, { "Cache-Control": "no-store" });
    res.end();
    return;
  }
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { "Content-Type": "text/plain" });
    res.end("method not allowed");
    return;
  }
  let rel = decodeURIComponent(url.pathname);
  if (rel === "/") rel = "/probe.html";
  const full = path.resolve(DIR, `.${rel}`);
  if (!full.startsWith(DIR + path.sep) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    res.end("not found");
    return;
  }
  const body = fs.readFileSync(full);
  const type = MIME[path.extname(full).toLowerCase()] || "application/octet-stream";
  res.writeHead(200, {
    "Content-Type": type,
    "Content-Length": body.length,
    "Cache-Control": "no-cache",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(req.method === "HEAD" ? undefined : body);
});

server.listen(port, "127.0.0.1", () => {
  console.log(`security-server listening on 127.0.0.1:${port}`);
});

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
