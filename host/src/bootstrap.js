/* Misty WebDesk bootstrap injected at document start by webdesk-host.
 * This file is embedded into the host binary and must stay self-contained.
 * It exposes only the capability-checked host RPC; no bridge token or raw
 * network access is provided.
 */
(function () {
  if (window.__webdesk) return;
  const listeners = new Map();
  const pending = new Map();
  const queued = [];
  let seq = 0;
  let readyDone = false;
  let readyResolve = null;
  const readyPromise = new Promise((resolve) => {
    readyResolve = resolve;
  });

  function dispatch(event, payload) {
    if (!readyDone) {
      queued.push([event, payload]);
      return;
    }
    const list = listeners.get(event) || [];
    for (const cb of [...list]) {
      try {
        cb(payload);
      } catch (_) {}
    }
  }

  const bridge = {
    version: 1,
    surface: null,
    ready: readyPromise,
    invoke(method, params) {
      return new Promise((resolve, reject) => {
        const id = ++seq;
        pending.set(id, { resolve, reject });
        try {
          window.webkit.messageHandlers.webdesk.postMessage(
            JSON.stringify({
              kind: "invoke",
              id,
              method: String(method),
              params: params === undefined ? null : params,
            }),
          );
        } catch (err) {
          pending.delete(id);
          reject({ code: "internal", message: "host transport unavailable: " + String(err) });
        }
      });
    },
    on(event, cb) {
      if (typeof cb !== "function") throw new TypeError("callback must be a function");
      const key = String(event);
      const list = listeners.get(key) || [];
      list.push(cb);
      listeners.set(key, list);
      return () => {
        const current = listeners.get(key) || [];
        const idx = current.indexOf(cb);
        if (idx >= 0) current.splice(idx, 1);
      };
    },
  };

  window.__webdesk = bridge;
  window.__webdeskDispatch = function (event, payload) {
    dispatch(String(event), payload);
  };
  window.__webdeskReply = function (id, ok, body) {
    const entry = pending.get(id);
    if (!entry) return;
    pending.delete(id);
    if (ok) entry.resolve(body);
    else entry.reject(body || { code: "internal", message: "host request failed" });
  };
  function announceReady() {
    try {
      window.webkit.messageHandlers.webdesk.postMessage(JSON.stringify({ kind: "ready" }));
    } catch (_) {}
  }
  if (document.readyState === "loading") {
    window.addEventListener("DOMContentLoaded", announceReady, { once: true });
  } else {
    announceReady();
  }
  window.__webdeskInit = function (surface, snapshot) {
    bridge.surface = surface || null;
    if (!readyDone) {
      readyDone = true;
      dispatch("state.reset", snapshot);
      if (readyResolve) readyResolve(snapshot);
      while (queued.length > 0) {
        const [event, payload] = queued.shift();
        dispatch(event, payload);
      }
    } else {
      dispatch("state.reset", snapshot);
    }
  };
})();
