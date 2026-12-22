// Misty WebDesk SDK (prototype ESM build).
// Wraps the bootstrap injected by webdesk-host and provides an in-memory mock
// provider so the Web UI can be developed in an ordinary browser.

export function createWebdesk(bootstrap = globalThis.__webdesk) {
  if (!bootstrap) return createMockWebdesk();

  let snapshot = null;
  const stateListeners = new Set();

  function setSnapshot(next) {
    snapshot = next || null;
    for (const cb of [...stateListeners]) {
      try {
        cb(snapshot);
      } catch (err) {
        console.error("webdesk state listener failed:", err);
      }
    }
  }

  bootstrap.on("state.reset", setSnapshot);
  const ready = Promise.resolve(bootstrap.ready).then((initial) => {
    if (!snapshot) setSnapshot(initial);
    return snapshot;
  });

  function invoke(method, params) {
    return bootstrap.invoke(method, params);
  }

  return {
    ready,
    bootstrap,
    currentSurface() {
      return bootstrap.surface || null;
    },
    snapshot() {
      return snapshot;
    },
    onState(cb) {
      stateListeners.add(cb);
      if (snapshot) {
        try {
          cb(snapshot);
        } catch (err) {
          console.error("webdesk state listener failed:", err);
        }
      }
      return () => stateListeners.delete(cb);
    },
    on(event, cb) {
      return bootstrap.on(event, cb);
    },
    invoke,
    windows: {
      focus(id) {
        return invoke("windows.focus", { id: Number(id) });
      },
      close(id) {
        return invoke("windows.close", id === undefined ? {} : { id: Number(id) });
      },
      moveToWorkspace(id, workspace) {
        return invoke("windows.moveToWorkspace", { id: Number(id), workspace: Number(workspace) });
      },
    },
    workspace: {
      activate(index) {
        return invoke("workspace.activate", { index: Number(index) });
      },
    },
    template: {
      command(name, payload) {
        return invoke("template.command", { name: String(name), payload: payload ?? null });
      },
      state() {
        return invoke("template.state");
      },
    },
    apps: {
      list() {
        return invoke("apps.list", {});
      },
      launch(id) {
        return invoke("apps.launch", { id: String(id) });
      },
    },
    stats: {
      subscribe(keys = ["cpu", "memory"]) {
        return invoke("stats.subscribe", { keys });
      },
      unsubscribe() {
        return invoke("stats.unsubscribe", {});
      },
    },
    surface: {
      show(id) {
        return invoke("surface.show", { id: String(id) });
      },
      hide(id) {
        return invoke("surface.hide", { id: String(id) });
      },
      list() {
        return invoke("surface.list", {});
      },
    },
    theme: {
      set(patch) {
        return invoke("theme.set", { patch: patch || {} });
      },
      setFor(output, patch) {
        return invoke("theme.setFor", { output: String(output), patch: patch || {} });
      },
    },
    providers: {
      list() {
        return invoke("providers.list", {});
      },
      get(id) {
        return invoke("providers.get", { id: String(id) });
      },
      snapshot() {
        return (snapshot && snapshot.providers) || {};
      },
    },
    host: {
      info() {
        return invoke("host.info", {});
      },
      diagnostics() {
        return invoke("host.diagnostics", {});
      },
    },
  };
}

export function createMockWebdesk(options = {}) {
  const params = new URLSearchParams(
    typeof location !== "undefined" ? location.search : "",
  );
  const surface = options.surface || params.get("surface") || "panel";
  const MODES = ["columns", "grid", "master"];
  let snapshot = {
    protocolVersion: 1,
    compositor: { api: "1", apiVersion: "1.1.0", compositor: "mock" },
    activeTemplate: { name: "webdesk", dir: null },
    windows: [
      {
        id: 1,
        title: "foot — shell",
        appId: "foot",
        active: true,
        workspace: 0,
        output: "mock-0",
        x: 12,
        y: 52,
        w: 460,
        h: 520,
      },
      {
        id: 2,
        title: "Firefox — Misty docs",
        appId: "firefox",
        active: false,
        workspace: 0,
        output: "mock-0",
        x: 484,
        y: 52,
        w: 460,
        h: 520,
      },
      {
        id: 3,
        title: "kitty — notes",
        appId: "kitty",
        active: false,
        workspace: 1,
        output: "mock-0",
        x: 12,
        y: 52,
        w: 460,
        h: 520,
      },
    ],
    outputs: [
      {
        name: "mock-0",
        x: 0,
        y: 0,
        w: 956,
        h: 600,
        active: true,
        scale: 1,
        usableX: 0,
        usableY: 40,
        usableW: 956,
        usableH: 560,
      },
    ],
    workspaces: { indices: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], active: 0, used: [0, 1] },
    theme: { global: {} },
    motion: { reducedMotion: false, animationsEnabled: true, durationMs: null, easing: "cubic-out" },
    template: {
      template: "webdesk",
      revision: 1,
      state: { layout: { mode: "columns", gap: 12 }, modes: MODES.slice() },
    },
    apps: [
      { id: "foot", name: "foot", exec: "foot", icon: "terminal", categories: ["System"] },
      { id: "firefox", name: "Firefox", exec: "firefox", icon: "web-browser", categories: ["Network"] },
      { id: "kitty", name: "kitty", exec: "kitty", icon: "terminal", categories: ["System"] },
      { id: "pavucontrol", name: "Volume Control", exec: "pavucontrol", icon: "audio", categories: ["Audio"] },
    ],
    stats: {
      cpu: { usage: 0.12 },
      memory: { totalKb: 16000000, availKb: 9000000 },
    },
    providers: {
      loadavg: {
        id: "loadavg",
        kind: "file",
        format: "text",
        intervalMs: 5000,
        status: "ok",
        value: "0.12 0.20 0.15 1/234 5678",
        error: null,
        updatedAtMs: 1700000000000,
      },
    },
    host: {
      version: "mock",
      surfaceId: surface,
      bridge: "connected",
      engine: "mock",
      diagnostics: {
        uptimeSeconds: 0,
        views: 0,
        surfaces: [],
        webProcessTerminations: {},
        totalWebProcessTerminations: 0,
        lastWebProcessTermination: null,
      },
    },
  };
  const listeners = new Set();
  function notify() {
    for (const cb of [...listeners]) {
      try {
        cb(snapshot);
      } catch (err) {
        console.error(err);
      }
    }
  }
  function updateLayout(fn) {
    const current = snapshot.template?.state?.layout || { mode: "columns", gap: 12 };
    const next = fn(current);
    snapshot = {
      ...snapshot,
      template: {
        ...snapshot.template,
        revision: (snapshot.template?.revision || 0) + 1,
        state: { ...(snapshot.template?.state || {}), layout: next, modes: MODES.slice() },
      },
    };
    notify();
    return { accepted: true };
  }
  const ready = Promise.resolve(snapshot);
  return {
    ready,
    bootstrap: null,
    currentSurface() {
      return {
        id: surface,
        output: "mock-0",
        layer: surface === "panel" ? "top" : surface === "overlay" ? "overlay" : "background",
        width: 956,
        height: surface === "panel" ? 40 : 600,
        scale: 1,
        visible: true,
      };
    },
    snapshot() {
      return snapshot;
    },
    onState(cb) {
      listeners.add(cb);
      cb(snapshot);
      return () => listeners.delete(cb);
    },
    on() {
      return () => {};
    },
    async invoke(method, params) {
      if (method === "state.snapshot") return snapshot;
      if (method === "host.info") return snapshot.host;
      if (method === "surface.list") return [];
      if (method === "stats.subscribe" || method === "stats.unsubscribe") return { ok: true };
      if (method === "stats.get") return snapshot.stats;
      if (method === "providers.list") return Object.values(snapshot.providers || {});
      if (method === "providers.get") {
        const entry = (snapshot.providers || {})[String(params && params.id)];
        if (!entry) throw { code: "not-found", message: "unknown provider" };
        return entry;
      }
      return { ok: true };
    },
    windows: {
      async focus(id) {
        snapshot = {
          ...snapshot,
          windows: snapshot.windows.map((w) => ({ ...w, active: w.id === Number(id) })),
        };
        notify();
        return { ok: true };
      },
      async close(id) {
        snapshot = { ...snapshot, windows: snapshot.windows.filter((w) => w.id !== Number(id)) };
        notify();
        return { ok: true };
      },
      async moveToWorkspace() {
        return { ok: true };
      },
    },
    workspace: {
      async activate(index) {
        snapshot = {
          ...snapshot,
          workspaces: { ...snapshot.workspaces, active: Number(index) },
        };
        notify();
        return { ok: true };
      },
    },
    template: {
      async command(name, payload) {
        if (name === "layout.cycle") {
          return updateLayout((cur) => ({
            ...cur,
            mode: MODES[(MODES.indexOf(cur.mode) + 1) % MODES.length],
          }));
        }
        if (name === "layout.set" && payload && typeof payload === "object") {
          return updateLayout((cur) => ({
            mode: MODES.includes(payload.mode) ? payload.mode : cur.mode,
            gap: Number.isFinite(payload.gap)
              ? Math.max(0, Math.min(48, Math.round(payload.gap)))
              : cur.gap,
          }));
        }
        return { accepted: true };
      },
      async state() {
        return snapshot.template;
      },
    },
    apps: {
      async list() {
        return snapshot.apps;
      },
      async launch() {
        return { ok: true };
      },
    },
    stats: {
      async subscribe() {
        return { ok: true };
      },
      async unsubscribe() {
        return { ok: true };
      },
    },
    surface: {
      async show(id) {
        if (id === "overlay") {
          const url = new URL(location.href);
          url.searchParams.set("surface", "overlay");
          window.location.href = url.toString();
        }
        return { ok: true };
      },
      async hide(id) {
        if (id === "overlay") {
          const url = new URL(location.href);
          url.searchParams.set("surface", "panel");
          window.location.href = url.toString();
        }
        return { ok: true };
      },
      async list() {
        return [];
      },
    },
    theme: {
      async set() {
        return { ok: true };
      },
      async setFor() {
        return { ok: true };
      },
    },
    providers: {
      async list() {
        return Object.values(snapshot.providers || {});
      },
      async get(id) {
        const entry = (snapshot.providers || {})[String(id)];
        if (!entry) throw { code: "not-found", message: "unknown provider" };
        return entry;
      },
      snapshot() {
        return snapshot.providers || {};
      },
    },
    host: {
      async info() {
        return snapshot.host;
      },
      async diagnostics() {
        return snapshot.host.diagnostics;
      },
    },
  };
}
