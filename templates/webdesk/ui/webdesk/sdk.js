// Misty WebDesk SDK (prototype ESM build).
// Wraps the bootstrap injected by webdesk-host and provides an in-memory mock
// provider so the Web UI can be developed in an ordinary browser.

export function createWebdesk(bootstrap = globalThis.__webdesk) {
  if (!bootstrap) return createMockWebdesk();

  let snapshot = null;
  let stats = null;
  let providers = null;
  let visibility = { visible: bootstrap.surface ? bootstrap.surface.visible !== false : true };
  const stateListeners = new Set();
  const templateStateListeners = new Set();
  const statsListeners = new Set();
  const providerListeners = new Set();
  const visibilityListeners = new Set();

  function emit(listeners, payload, label) {
    for (const cb of [...listeners]) {
      try {
        cb(payload);
      } catch (err) {
        console.error(`webdesk ${label} listener failed:`, err);
      }
    }
  }

  function setSnapshot(next) {
    snapshot = next || null;
    if (snapshot && snapshot.stats) stats = snapshot.stats;
    if (snapshot && snapshot.providers) providers = snapshot.providers;
    emit(stateListeners, snapshot, "state");
  }

  function setStats(next) {
    stats = next || {};
    if (snapshot) snapshot = { ...snapshot, stats };
    emit(statsListeners, stats, "stats");
  }

  function setProviders(next) {
    providers = next || {};
    if (snapshot) snapshot = { ...snapshot, providers };
    emit(providerListeners, providers, "providers");
  }

  function setVisibility(next) {
    visibility = { visible: !(next && next.visible === false) };
    if (bootstrap.surface) bootstrap.surface.visible = visibility.visible;
    emit(visibilityListeners, visibility, "visibility");
  }

  function setTemplateState(payload) {
    if (!payload || typeof payload !== "object") return;
    if (snapshot) {
      snapshot = {
        ...snapshot,
        template: { ...(snapshot.template || {}), ...payload },
      };
    }
    emit(templateStateListeners, payload, "template");
  }

  bootstrap.on("state.reset", setSnapshot);
  bootstrap.on("template.state", setTemplateState);
  bootstrap.on("stats.reset", setStats);
  bootstrap.on("providers.reset", setProviders);
  bootstrap.on("surface.visibility", setVisibility);
  const ready = Promise.resolve(bootstrap.ready).then((initial) => {
    if (!snapshot) setSnapshot(initial);
    if (!stats && snapshot && snapshot.stats) stats = snapshot.stats;
    if (!providers && snapshot && snapshot.providers) providers = snapshot.providers;
    return snapshot;
  });

  function invoke(method, params) {
    return bootstrap.invoke(method, params);
  }

  function subscribe(listeners, current, cb, label) {
    listeners.add(cb);
    if (current != null) {
      try {
        cb(current);
      } catch (err) {
        console.error(`webdesk ${label} listener failed:`, err);
      }
    }
    return () => listeners.delete(cb);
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
      return subscribe(stateListeners, snapshot, cb, "state");
    },
    onTemplateState(cb) {
      return subscribe(templateStateListeners, snapshot && snapshot.template, cb, "template");
    },
    onStats(cb) {
      return subscribe(statsListeners, stats || (snapshot && snapshot.stats) || null, cb, "stats");
    },
    onProviders(cb) {
      return subscribe(
        providerListeners,
        providers || (snapshot && snapshot.providers) || null,
        cb,
        "providers",
      );
    },
    onVisibility(cb) {
      return subscribe(visibilityListeners, visibility, cb, "visibility");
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
      setFlags(id, flags) {
        const patch = flags && typeof flags === "object" ? flags : {};
        return invoke("windows.setFlags", { ...patch, id: Number(id) });
      },
      move(id, x, y) {
        return invoke("windows.move", { id: Number(id), x: Number(x), y: Number(y) });
      },
      resize(id, w, h) {
        return invoke("windows.resize", { id: Number(id), w: Number(w), h: Number(h) });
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
      get() {
        return invoke("stats.get");
      },
      snapshot() {
        return stats || (snapshot && snapshot.stats) || {};
      },
    },
    surface: {
      show(id) {
        return invoke("surface.show", { id: String(id) });
      },
      setKeyboard(id, keyboard) {
        return invoke("surface.setKeyboard", { id: String(id), keyboard: String(keyboard) });
      },
      setInput(id, input) {
        return invoke("surface.setInput", { id: String(id), input: String(input) });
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
        return providers || (snapshot && snapshot.providers) || {};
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
        minimized: false,
        alwaysOnTop: false,
        floating: null,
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
        minimized: false,
        alwaysOnTop: false,
        floating: null,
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
        minimized: false,
        alwaysOnTop: false,
        floating: null,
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
      state: {
        layout: { mode: "columns", gap: 12 },
        workspace: 0,
        workspaceLayouts: {},
        modes: MODES.slice(),
      },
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
  const eventListeners = new Map();
  let surfaceVisible = surface !== "overlay";
  let providerPushed = false;
  function emitEvent(event, payload) {
    for (const cb of [...(eventListeners.get(event) || [])]) {
      try {
        cb(payload);
      } catch (err) {
        console.error(err);
      }
    }
  }
  function onEvent(event, cb) {
    if (!eventListeners.has(event)) eventListeners.set(event, new Set());
    eventListeners.get(event).add(cb);
    return () => eventListeners.get(event)?.delete(cb);
  }
  let lastTemplateEnvelope = JSON.stringify(snapshot.template || null);
  function notify() {
    for (const cb of [...listeners]) {
      try {
        cb(snapshot);
      } catch (err) {
        console.error(err);
      }
    }
    const envelope = JSON.stringify(snapshot.template || null);
    if (envelope !== lastTemplateEnvelope) {
      lastTemplateEnvelope = envelope;
      emitEvent("template.state", {
        ...(snapshot.template || {}),
        hostTimeMs: Date.now(),
      });
    }
  }
  const baseLayout = { mode: "columns", gap: 12 };
  function activeWorkspaceIndex() {
    const value = Number(snapshot.workspaces && snapshot.workspaces.active);
    return Number.isInteger(value) && value >= 0 ? value : 0;
  }
  function layoutForWorkspace(index) {
    const layouts = snapshot.template?.state?.workspaceLayouts || {};
    const entry = layouts[String(index)];
    return entry ? { ...entry } : { ...baseLayout };
  }
  function updateLayout(fn) {
    const workspace = activeWorkspaceIndex();
    const current = layoutForWorkspace(workspace);
    const next = fn(current);
    const workspaceLayouts = {
      ...(snapshot.template?.state?.workspaceLayouts || {}),
      [String(workspace)]: next,
    };
    snapshot = {
      ...snapshot,
      template: {
        ...snapshot.template,
        revision: (snapshot.template?.revision || 0) + 1,
        state: {
          ...(snapshot.template?.state || {}),
          layout: next,
          workspace,
          workspaceLayouts,
          modes: MODES.slice(),
        },
      },
    };
    notify();
    return { accepted: true };
  }
  function setActiveWorkspace(index) {
    const workspace = Number(index);
    snapshot = {
      ...snapshot,
      workspaces: { ...snapshot.workspaces, active: workspace },
      template: {
        ...snapshot.template,
        state: {
          ...snapshot.template.state,
          workspace,
          layout: layoutForWorkspace(workspace),
        },
      },
    };
    notify();
    return { ok: true };
  }
  const WINDOW_FLAG_KEYS = ["floating", "minimized", "alwaysOnTop", "workspace"];
  function validRect(rect) {
    return (
      rect &&
      typeof rect === "object" &&
      !Array.isArray(rect) &&
      ["x", "y", "w", "h"].every((key) => Number.isInteger(rect[key])) &&
      rect.w >= 1 &&
      rect.h >= 1
    );
  }
  function updateWindow(id, updater) {
    const wid = Number(id);
    const index = snapshot.windows.findIndex((win) => win.id === wid);
    if (index < 0) throw { code: "not-found", message: "unknown window" };
    const next = snapshot.windows.slice();
    next[index] = updater({ ...next[index] });
    snapshot = { ...snapshot, windows: next };
    notify();
    return { ok: true };
  }
  function applyWindowFlags(id, flags) {
    if (!flags || typeof flags !== "object" || Array.isArray(flags)) {
      throw { code: "invalid-params", message: "flags must be an object" };
    }
    for (const key of Object.keys(flags)) {
      if (!WINDOW_FLAG_KEYS.includes(key)) {
        throw { code: "invalid-params", message: `unknown window flag ${key}` };
      }
    }
    if ("floating" in flags && flags.floating !== null && !validRect(flags.floating)) {
      throw { code: "invalid-params", message: "floating must be a rect or null" };
    }
    if ("minimized" in flags && typeof flags.minimized !== "boolean") {
      throw { code: "invalid-params", message: "minimized must be boolean" };
    }
    if ("alwaysOnTop" in flags && typeof flags.alwaysOnTop !== "boolean") {
      throw { code: "invalid-params", message: "alwaysOnTop must be boolean" };
    }
    if (
      "workspace" in flags &&
      flags.workspace !== null &&
      !(Number.isInteger(flags.workspace) && flags.workspace >= 0)
    ) {
      throw { code: "invalid-params", message: "workspace must be a non-negative integer or null" };
    }
    return updateWindow(id, (win) => {
      if ("floating" in flags) {
        if (flags.floating === null) {
          win.floating = null;
        } else {
          const rect = flags.floating;
          win.floating = { x: rect.x, y: rect.y, w: rect.w, h: rect.h };
          win.x = rect.x;
          win.y = rect.y;
          win.w = rect.w;
          win.h = rect.h;
        }
      }
      if ("minimized" in flags) win.minimized = flags.minimized;
      if ("alwaysOnTop" in flags) win.alwaysOnTop = flags.alwaysOnTop;
      if ("workspace" in flags) win.workspace = flags.workspace;
      return win;
    });
  }
  function moveWindow(id, x, y) {
    if (!Number.isInteger(x) || !Number.isInteger(y)) {
      throw { code: "invalid-params", message: "x and y must be integers" };
    }
    return updateWindow(id, (win) => {
      win.floating = { x, y, w: win.w, h: win.h };
      win.x = x;
      win.y = y;
      return win;
    });
  }
  function resizeWindow(id, w, h) {
    if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1) {
      throw { code: "invalid-params", message: "w and h must be >= 1" };
    }
    return updateWindow(id, (win) => {
      win.floating = { x: win.x, y: win.y, w, h };
      win.w = w;
      win.h = h;
      return win;
    });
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
        visible: surfaceVisible,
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
    onTemplateState(cb) {
      const off = onEvent("template.state", cb);
      if (snapshot.template) cb({ ...snapshot.template, hostTimeMs: Date.now() });
      return off;
    },
    onStats(cb) {
      const off = onEvent("stats.reset", cb);
      cb(snapshot.stats);
      return off;
    },
    onProviders(cb) {
      const off = onEvent("providers.reset", cb);
      cb(snapshot.providers || {});
      return off;
    },
    onVisibility(cb) {
      const off = onEvent("surface.visibility", cb);
      cb({ visible: surfaceVisible });
      return off;
    },
    on(event, cb) {
      return onEvent(event, cb);
    },
    async invoke(method, params) {
      if (method === "state.snapshot") return snapshot;
      if (method === "host.info") return snapshot.host;
      if (method === "surface.list") return [];
      if (method === "stats.subscribe") {
        setTimeout(() => emitEvent("stats.reset", { ...snapshot.stats }), 0);
        return { ok: true };
      }
      if (method === "stats.unsubscribe") return { ok: true };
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
      async moveToWorkspace(id, workspace) {
        const wid = Number(id);
        if (snapshot.windows.some((w) => w.id === wid)) {
          snapshot = {
            ...snapshot,
            windows: snapshot.windows.map((w) =>
              w.id === wid ? { ...w, workspace: Number(workspace) } : w,
            ),
          };
          notify();
        }
        return { ok: true };
      },
      async setFlags(id, flags) {
        return applyWindowFlags(id, flags);
      },
      async move(id, x, y) {
        return moveWindow(id, Number(x), Number(y));
      },
      async resize(id, w, h) {
        return resizeWindow(id, Number(w), Number(h));
      },
    },
    workspace: {
      async activate(index) {
        return setActiveWorkspace(index);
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
        if (name === "workspace.set" && payload && typeof payload === "object") {
          const index = Number(payload.index);
          if (Number.isInteger(index) && index >= 0) {
            return setActiveWorkspace(index);
          }
        }
        if (name === "workspace.sync") return { ok: true };
        if (name === "ui.quality.set") {
          const quality =
            payload && typeof payload === "object" ? payload.quality : payload;
          const next = ["full", "balanced", "minimal"].includes(quality) ? quality : "full";
          snapshot = {
            ...snapshot,
            template: {
              ...snapshot.template,
              state: { ...snapshot.template.state, quality: next },
            },
          };
          notify();
          return { ok: true };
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
        setTimeout(() => emitEvent("stats.reset", { ...snapshot.stats }), 0);
        return { ok: true };
      },
      async unsubscribe() {
        return { ok: true };
      },
      async get() {
        return snapshot.stats;
      },
      snapshot() {
        return snapshot.stats;
      },
    },
    surface: {
      async show(id) {
        if (String(id) === surface) {
          surfaceVisible = true;
          emitEvent("surface.visibility", { visible: true });
        }
        if (String(id) === "overlay" && typeof location !== "undefined") {
          const url = new URL(location.href);
          url.searchParams.set("surface", "overlay");
          location.href = url.toString();
        }
        return { ok: true };
      },
      async hide(id) {
        if (String(id) === surface) {
          surfaceVisible = false;
          emitEvent("surface.visibility", { visible: false });
        }
        if (String(id) === "overlay" && typeof location !== "undefined") {
          const url = new URL(location.href);
          url.searchParams.set("surface", "panel");
          location.href = url.toString();
        }
        return { ok: true };
      },
      async setKeyboard(id, keyboard) {
        if (!["none", "on_demand", "exclusive"].includes(String(keyboard))) {
          throw { code: "invalid-params", message: "unknown keyboard mode" };
        }
        return { ok: true };
      },
      async setInput(id, input) {
        if (!["auto", "none"].includes(String(input))) {
          throw { code: "invalid-params", message: "unknown input mode" };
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
        if (!providerPushed) {
          providerPushed = true;
          setTimeout(() => emitEvent("providers.reset", snapshot.providers || {}), 0);
        }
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
