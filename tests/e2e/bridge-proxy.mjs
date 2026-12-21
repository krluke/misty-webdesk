#!/usr/bin/env node
// Loopback HTTP proxy used by the reconnect E2E test. It forwards to a Misty
// bridge and deliberately drops each SSE stream after --drop-ms so the host's
// reconnecting event loop is exercised without touching the compositor.
import http from "node:http";
import fs from "node:fs";

const args = process.argv.slice(2);
let port = 0;
let upstream = "";
let logFile = "";
let dropMs = 700;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--port" && args[i + 1]) port = Number(args[++i]);
  else if (args[i] === "--upstream" && args[i + 1]) upstream = args[++i];
  else if (args[i] === "--log" && args[i + 1]) logFile = args[++i];
  else if (args[i] === "--drop-ms" && args[i + 1]) dropMs = Number(args[++i]) || 700;
  else if (args[i] === "--help" || args[i] === "-h") {
    console.log(
      "usage: node tests/e2e/bridge-proxy.mjs --port N --upstream URL --log FILE [--drop-ms N]",
    );
    process.exit(0);
  }
}
if (!port || !upstream || !logFile) {
  console.error("port, upstream, and log paths are required");
  process.exit(2);
}

function logRequest(method, pathname) {
  try {
    fs.appendFileSync(logFile, `${method} ${pathname}\n`);
  } catch (_) {}
}

const server = http.createServer((req, res) => {
  const target = new URL(req.url || "/", upstream);
  const pathname = target.pathname;
  logRequest(req.method || "GET", pathname);
  const headers = { ...req.headers, host: target.host };
  const up = http.request(
    target,
    { method: req.method, headers },
    (upRes) => {
      res.writeHead(upRes.statusCode || 502, upRes.headers);
      if (pathname === "/events") {
        res.flushHeaders();
        upRes.pipe(res);
        const timer = setTimeout(() => {
          upRes.destroy();
          res.destroy();
        }, dropMs);
        const clear = () => clearTimeout(timer);
        upRes.on("close", clear);
        res.on("close", clear);
      } else {
        upRes.pipe(res);
      }
    },
  );
  up.on("error", () => {
    if (!res.headersSent) {
      res.writeHead(502, { "Content-Type": "text/plain" });
      res.end("upstream unavailable");
    } else {
      res.destroy();
    }
  });
  res.on("close", () => {
    if (!res.writableEnded) up.destroy();
  });
  req.pipe(up);
});

server.listen(port, "127.0.0.1", () => {
  console.log(`bridge-proxy listening on 127.0.0.1:${port} -> ${upstream}`);
});

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
