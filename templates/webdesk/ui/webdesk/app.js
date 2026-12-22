import { createWebdesk } from "./sdk.js";

const w = createWebdesk();
const root = document.getElementById("app");
const params = new URLSearchParams(window.location.search);
const surfaceId = (w.currentSurface() && w.currentSurface().id) || params.get("surface") || "panel";

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key.startsWith("on") && typeof value === "function") {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (value !== undefined && value !== null && value !== false) {
      node.setAttribute(key, value === true ? "" : String(value));
    }
  }
  for (const child of [].concat(children)) {
    if (child === null || child === undefined) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

function layoutOf(snapshot) {
  const raw = snapshot && snapshot.template && snapshot.template.state && snapshot.template.state.layout;
  return {
    mode: raw && typeof raw.mode === "string" ? raw.mode : "columns",
    gap: raw && Number.isFinite(raw.gap) ? raw.gap : 12,
  };
}

function activeWorkspace(snapshot) {
  return snapshot && snapshot.workspaces ? snapshot.workspaces.active : 0;
}

function cpuPercent(snapshot) {
  const usage = snapshot && snapshot.stats && snapshot.stats.cpu && snapshot.stats.cpu.usage;
  if (typeof usage !== "number" || !Number.isFinite(usage)) return null;
  const pct = usage <= 1 ? usage * 100 : usage;
  return Math.max(0, Math.min(999, Math.round(pct)));
}

function memPercent(snapshot) {
  const m = snapshot && snapshot.stats && snapshot.stats.memory;
  if (!m || !Number.isFinite(m.totalKb) || m.totalKb <= 0 || !Number.isFinite(m.availKb)) return null;
  return Math.max(0, Math.min(100, Math.round((1 - m.availKb / m.totalKb) * 100)));
}

function providerValue(provider) {
  if (!provider || provider.status !== "ok" || provider.value === null || provider.value === undefined) {
    return null;
  }
  return typeof provider.value === "string" ? provider.value : JSON.stringify(provider.value);
}

function errorBanner(text) {
  return el("div", { class: "error-banner", text });
}

function applyVisualContext(snapshot) {
  const theme = snapshot && snapshot.theme && snapshot.theme.global;
  if (theme && typeof theme === "object") {
    const vars = {
      accent: "--accent",
      text: "--text",
      muted: "--muted",
      background: "--bg",
      panel: "--panel",
      panelAlt: "--panel-2",
      border: "--border",
      radius: "--radius",
      font: "--sans",
    };
    for (const [key, cssVar] of Object.entries(vars)) {
      const value = theme[key];
      if (typeof value === "string" && value.length > 0 && value.length < 200) {
        document.documentElement.style.setProperty(cssVar, value);
      }
    }
  }
  const reduced = !!(snapshot && snapshot.motion && snapshot.motion.reducedMotion);
  document.documentElement.classList.toggle("reduce-motion", reduced);
}

function renderPanel() {
  const brand = el("div", { class: "brand" }, ["Misty", el("span", { text: "WebDesk" })]);
  const workspaces = el("div", { class: "ws-group group" });
  const layoutGroup = el("div", { class: "layout-group group" });
  const modeBtn = el("button", { class: "chip-btn", title: "Cycle layout mode", "data-testid": "layout-mode" });
  const gapLabel = el("span", { class: "stat" });
  const gapDown = el("button", { class: "icon-btn", text: "−", title: "Decrease gap", "data-testid": "gap-down" });
  const gapUp = el("button", { class: "icon-btn", text: "+", title: "Increase gap", "data-testid": "gap-up" });
  const activeWindow = el("div", { class: "active-window idle", text: "no active window" });
  const cpu = el("span", { class: "stat", text: "CPU –" });
  const mem = el("span", { class: "stat", text: "MEM –" });
  const load = el("span", { class: "stat", text: "LOAD –", title: "Provider: loadavg" });
  const clock = el("span", { class: "clock", text: "--:--" });
  const overviewBtn = el("button", { class: "chip-btn overview-btn", text: "Overview", title: "Open overview", "data-testid": "overview" });
  const error = el("div", {});

  layoutGroup.append(modeBtn, gapLabel, gapDown, gapUp);
  const statsGroup = el("div", { class: "group" }, [cpu, mem, load, clock]);
  const spacer = el("div", { class: "spacer" });
  const panel = el("header", { class: "panel" }, [
    brand,
    workspaces,
    layoutGroup,
    activeWindow,
    spacer,
    statsGroup,
    overviewBtn,
    error,
  ]);
  root.replaceChildren(panel);

  let currentLayout = { mode: "columns", gap: 12 };
  overviewBtn.addEventListener("click", async () => {
    try {
      await w.surface.show("overlay");
    } catch (err) {
      console.error("failed to show overlay", err);
    }
  });
  modeBtn.addEventListener("click", () => {
    w.template.command("layout.cycle").catch((err) => console.error("layout cycle failed", err));
  });
  gapDown.addEventListener("click", () => {
    const gap = Math.max(0, currentLayout.gap - 4);
    w.template.command("layout.set", { mode: currentLayout.mode, gap }).catch((err) =>
      console.error("layout gap failed", err),
    );
  });
  gapUp.addEventListener("click", () => {
    const gap = Math.min(48, currentLayout.gap + 4);
    w.template.command("layout.set", { mode: currentLayout.mode, gap }).catch((err) =>
      console.error("layout gap failed", err),
    );
  });

  function renderClock() {
    const now = new Date();
    clock.textContent = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  }
  setInterval(renderClock, 1000);
  renderClock();

  w.onState((snapshot) => {
    if (!snapshot) return;
    applyVisualContext(snapshot);
    currentLayout = layoutOf(snapshot);
    const activeWs = activeWorkspace(snapshot);
    const used = new Set((snapshot.workspaces && snapshot.workspaces.used) || [activeWs]);
    const indices = (snapshot.workspaces && snapshot.workspaces.indices) || [0, 1, 2, 3, 4];
    workspaces.replaceChildren(
      ...indices.map((index) => {
        const classes = ["ws-btn"];
        if (used.has(index)) classes.push("used");
        if (index === activeWs) classes.push("active");
        return el("button", {
          class: classes.join(" "),
          text: String(index),
          title: `Workspace ${index}`,
          "data-testid": `workspace-${index}`,
          onclick: () =>
            w.workspace
              .activate(index)
              .catch((err) => console.error("workspace activate failed", err)),
        });
      }),
    );

    modeBtn.replaceChildren(
      "Layout ",
      el("strong", { text: currentLayout.mode }),
    );
    gapLabel.textContent = `gap ${currentLayout.gap}`;

    const windows = Array.isArray(snapshot.windows) ? snapshot.windows : [];
    const active =
      windows.find((win) => win.active) ||
      windows.find((win) => win.workspace === null || win.workspace === undefined || win.workspace === activeWs);
    if (active) {
      activeWindow.textContent = active.title || active.appId || `window ${active.id}`;
      activeWindow.title = activeWindow.textContent;
      activeWindow.classList.remove("idle");
    } else {
      activeWindow.textContent = "no active window";
      activeWindow.title = "";
      activeWindow.classList.add("idle");
    }

    const cpuPct = cpuPercent(snapshot);
    cpu.textContent = cpuPct === null ? "CPU –" : `CPU ${cpuPct}%`;
    const memPct = memPercent(snapshot);
    mem.textContent = memPct === null ? "MEM –" : `MEM ${memPct}%`;
    const loadText = providerValue(snapshot.providers && snapshot.providers.loadavg);
    if (loadText === null) {
      load.textContent = "LOAD –";
      load.title = "Provider: loadavg";
    } else {
      const trimmed = loadText.trim();
      const first = trimmed.split(/\s+/)[0] || "–";
      load.textContent = `LOAD ${first}`;
      load.title = `Provider loadavg: ${trimmed}`;
    }

    const host = snapshot.host || {};
    if (host.bridge && host.bridge !== "connected") {
      error.replaceChildren(errorBanner(`bridge: ${host.bridge}${host.error ? ` (${host.error})` : ""}`));
    } else {
      error.replaceChildren();
    }
  });
}

function renderOverlay() {
  const closeBtn = el("button", { class: "chip-btn", text: "Close (Esc)" });
  const wsGrid = el("div", { class: "ws-grid" });
  const windowList = el("div", { class: "window-list" });
  const modeButtons = el("div", { class: "layout-row" });
  const gapReadout = el("span", { class: "gap-readout" });
  const gapDown = el("button", { class: "icon-btn", text: "−" });
  const gapUp = el("button", { class: "icon-btn", text: "+" });
  const search = el("input", {
    class: "search",
    id: "search",
    type: "text",
    placeholder: "Search apps — IME test input",
    autocomplete: "off",
    spellcheck: "false",
  });
  const appList = el("div", { class: "app-list" });
  const hint = el("div", {
    class: "hint",
    text: "Type to filter. Enter launches the first result. Esc closes the overlay.",
  });
  const error = el("div", {});

  const header = el("div", { class: "overlay-head" }, [
    el("div", {}, [
      el("h1", { text: "WebDesk Overview" }),
      el("p", { text: "Declarative layout state lives in the Misty template." }),
    ]),
    el("div", { class: "spacer" }),
    closeBtn,
  ]);
  const grid = el("div", { class: "overlay-grid" }, [
    el("section", { class: "card" }, [el("h2", { text: "Workspaces" }), wsGrid]),
    el("section", { class: "card" }, [el("h2", { text: "Windows" }), windowList]),
  ]);
  const layoutCard = el("section", { class: "card" }, [
    el("h2", { text: "Layout policy" }),
    modeButtons,
  ]);
  layoutCard.append(el("div", { class: "layout-row" }, [gapDown, gapReadout, gapUp]));
  const providerList = el("div", { class: "window-list" });
  const providersCard = el("section", { class: "card" }, [
    el("h2", { text: "Host providers" }),
    providerList,
  ]);
  const launcherCard = el("section", { class: "card" }, [
    el("h2", { text: "Launcher / search" }),
    search,
    appList,
    hint,
  ]);
  const card = el("div", { class: "overlay-card" }, [header, grid, layoutCard, providersCard, launcherCard, error]);
  root.replaceChildren(el("div", { class: "overlay" }, [card]));

  let snapshot = null;
  let currentLayout = { mode: "columns", gap: 12 };
  let query = "";

  function hideOverlay() {
    w.surface.hide("overlay").catch(() => {});
  }
  closeBtn.addEventListener("click", hideOverlay);
  window.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") {
      ev.preventDefault();
      hideOverlay();
    }
  });
  gapDown.addEventListener("click", () => {
    w.template.command("layout.set", {
      mode: currentLayout.mode,
      gap: Math.max(0, currentLayout.gap - 4),
    });
  });
  gapUp.addEventListener("click", () => {
    w.template.command("layout.set", {
      mode: currentLayout.mode,
      gap: Math.min(48, currentLayout.gap + 4),
    });
  });
  search.addEventListener("input", () => {
    query = search.value;
    renderApps();
  });
  search.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && !ev.isComposing) {
      const first = filteredApps()[0];
      if (first) launchApp(first.id);
    }
  });

  function filteredApps() {
    const apps = (snapshot && snapshot.apps) || [];
    const q = query.trim().toLowerCase();
    if (!q) return apps;
    return apps.filter((app) => {
      const hay = [app.name, app.id, app.exec, app.categories?.join(" ")].filter(Boolean).join(" ").toLowerCase();
      return hay.includes(q);
    });
  }

  function launchApp(id) {
    w.apps
      .launch(id)
      .then(hideOverlay)
      .catch((err) => console.error("launch failed", err));
  }

  function renderApps() {
    const apps = filteredApps().slice(0, 12);
    appList.replaceChildren(
      ...apps.map((app) =>
        el("button", {
          class: "app-btn",
          text: app.name || app.id,
          title: app.exec || app.id,
          onclick: () => launchApp(app.id),
        }),
      ),
    );
  }

  function focusWindow(id) {
    w.windows
      .focus(id)
      .then(hideOverlay)
      .catch((err) => console.error("focus failed", err));
  }

  w.onState((next) => {
    snapshot = next;
    if (!snapshot) return;
    applyVisualContext(snapshot);
    currentLayout = layoutOf(snapshot);
    const activeWs = activeWorkspace(snapshot);
    const used = new Set((snapshot.workspaces && snapshot.workspaces.used) || [activeWs]);
    const indices = (snapshot.workspaces && snapshot.workspaces.indices) || [0, 1, 2, 3, 4];
    wsGrid.replaceChildren(
      ...indices.map((index) => {
        const classes = ["ws-tile"];
        if (used.has(index)) classes.push("used");
        if (index === activeWs) classes.push("active");
        return el("button", {
          class: classes.join(" "),
          text: String(index),
          onclick: () => {
            w.workspace.activate(index).then(hideOverlay).catch(() => {});
          },
        });
      }),
    );

    const windows = Array.isArray(snapshot.windows) ? snapshot.windows : [];
    if (windows.length === 0) {
      windowList.replaceChildren(el("div", { class: "hint", text: "No windows" }));
    } else {
      windowList.replaceChildren(
        ...windows.map((win) => {
          const meta = `${win.output || "?"} · ws ${win.workspace ?? "all"}`;
          const isFloat = win.floating !== null && win.floating !== undefined;
          return el(
            "div",
            { class: win.active ? "window-row active" : "window-row" },
            [
              el(
                "button",
                {
                  class: "window-main",
                  onclick: () => focusWindow(win.id),
                },
                [
                  el("span", { class: "app", text: win.appId || "app" }),
                  el("span", { class: "title", text: win.title || `window ${win.id}` }),
                  el("span", { class: "meta", text: meta }),
                ],
              ),
              el("button", {
                class: "icon-btn",
                text: isFloat ? "Tile" : "Float",
                title: isFloat ? "Clear floating flag" : "Float window at current geometry",
                onclick: () => {
                  const patch = isFloat
                    ? { floating: null }
                    : {
                        floating: {
                          x: Number.isFinite(win.x) ? Math.round(win.x) : 0,
                          y: Number.isFinite(win.y) ? Math.round(win.y) : 0,
                          w: Number.isFinite(win.w) && win.w >= 1 ? Math.round(win.w) : 480,
                          h: Number.isFinite(win.h) && win.h >= 1 ? Math.round(win.h) : 320,
                        },
                      };
                  w.windows.setFlags(win.id, patch).catch((err) =>
                    console.error("window flags failed", err),
                  );
                },
              }),
            ],
          );
        }),
      );
    }

    modeButtons.replaceChildren(
      ...["columns", "grid", "master"].map((mode) =>
        el("button", {
          class: mode === currentLayout.mode ? "layout-btn active" : "layout-btn",
          text: mode,
          onclick: () =>
            w.template.command("layout.set", { mode, gap: currentLayout.gap }),
        }),
      ),
    );
    gapReadout.textContent = `gap ${currentLayout.gap}`;
    const providers = Object.values(snapshot.providers || {});
    if (providers.length === 0) {
      providerList.replaceChildren(el("div", { class: "hint", text: "No providers declared in manifest." }));
    } else {
      providerList.replaceChildren(
        ...providers.map((provider) => {
          const value =
            provider.status === "ok"
              ? providerValue(provider) ?? ""
              : provider.status === "error"
                ? provider.error || "error"
                : "pending…";
          return el("div", { class: "window-row" }, [
            el("span", { class: "app", text: provider.id }),
            el("span", { class: "title", text: String(value), title: String(value) }),
            el("span", { class: "meta", text: `${provider.kind}/${provider.format}` }),
          ]);
        }),
      );
    }
    renderApps();

    const host = snapshot.host || {};
    if (host.bridge && host.bridge !== "connected") {
      error.replaceChildren(errorBanner(`bridge: ${host.bridge}${host.error ? ` (${host.error})` : ""}`));
    } else {
      error.replaceChildren();
    }
  });

  focusFirstInput();

  function focusFirstInput() {
    setTimeout(() => {
      try {
        search.focus();
      } catch (_) {}
    }, 30);
  }
}

if (surfaceId === "overlay") {
  renderOverlay();
} else {
  renderPanel();
}
