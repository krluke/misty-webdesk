import { createWebdesk } from "./sdk.js";
import { WORKSPACES, workspaceMeta, workspaceNumber } from "./workspaces.js";

const w = createWebdesk();
const root = document.getElementById("app");
const params = new URLSearchParams(window.location.search);
const surfaceId = (w.currentSurface() && w.currentSurface().id) || params.get("surface") || "panel";
document.documentElement.dataset.surface = surfaceId;

const rootStyle = document.documentElement.style;
const MODES = ["columns", "grid", "master"];
const MODE_META = {
  columns: { label: "Columns", icon: "columns", hint: "Equal tiled columns" },
  grid: { label: "Grid", icon: "grid", hint: "Balanced tile grid" },
  master: { label: "Master", icon: "master", hint: "Primary pane + stack" },
};

const ICONS = {
  dot: '<circle cx="12" cy="12" r="3" fill="currentColor" stroke="none"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1.6"/><rect x="14" y="3" width="7" height="7" rx="1.6"/><rect x="3" y="14" width="7" height="7" rx="1.6"/><rect x="14" y="14" width="7" height="7" rx="1.6"/>',
  columns: '<rect x="3" y="4" width="7" height="16" rx="1.8"/><rect x="14" y="4" width="7" height="16" rx="1.8"/>',
  master: '<rect x="3" y="4" width="10" height="16" rx="1.8"/><rect x="16" y="4" width="5" height="7" rx="1.6"/><rect x="16" y="13" width="5" height="7" rx="1.6"/>',
  chevron: '<path d="M9 6l6 6-6 6"/>',
  minus: '<path d="M5 12h14"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  window: '<rect x="3" y="4" width="18" height="16" rx="2.4"/><path d="M3 9h18"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/>',
  float: '<rect x="4" y="4" width="16" height="16" rx="2"/><rect x="8" y="8" width="8" height="8" rx="1" fill="currentColor" stroke="none" opacity=".7"/>',
  tile: '<rect x="3" y="4" width="8" height="16" rx="1.8"/><rect x="13" y="4" width="8" height="16" rx="1.8"/>',
  pin: '<path d="M9 4h6l-1 5 3 3v2H7v-2l3-3-1-5z"/><path d="M12 14v6"/>',
  minimize: '<path d="M5 12h14"/>',
  film: '<rect x="3" y="4" width="18" height="16" rx="2.2"/><path d="M8 4v16M16 4v16M3 9h5M16 9h5M3 15h5M16 15h5"/>',
  terminal: '<path d="M4 17l5-5-5-5"/><path d="M12 19h8"/>',
  cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/>',
  memory: '<rect x="3" y="7" width="18" height="10" rx="2"/><path d="M7 10v4M11 10v4M15 10v4M19 10v4"/>',
  activity: '<path d="M3 12h4l2.5-6 5 12 2.5-6h4"/>',
};

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key === "html") node.innerHTML = value;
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

function icon(name, cls = "ico") {
  return el("span", {
    class: cls,
    "aria-hidden": "true",
    html: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ICONS.dot}</svg>`,
  });
}

const APP_PALETTES = [
  ["#60a5fa", "#22d3ee"],
  ["#c084fc", "#f472b6"],
  ["#34d399", "#a3e635"],
  ["#fbbf24", "#fb923c"],
  ["#f87171", "#fb7185"],
  ["#38bdf8", "#818cf8"],
  ["#2dd4bf", "#86efac"],
];

function appPalette(appId) {
  const text = String(appId || "app");
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  return APP_PALETTES[hash % APP_PALETTES.length];
}

function appGlyph(appId) {
  const text = String(appId || "app").trim();
  return (text[0] || "?").toUpperCase();
}

function layoutOf(snapshot) {
  const raw = snapshot && snapshot.template && snapshot.template.state && snapshot.template.state.layout;
  return {
    mode: raw && typeof raw.mode === "string" && MODES.includes(raw.mode) ? raw.mode : "columns",
    gap: raw && Number.isFinite(raw.gap) ? Math.max(0, Math.min(48, Math.round(raw.gap))) : 12,
  };
}

function inputPolicyOf(snapshot) {
  const raw = snapshot && snapshot.template && snapshot.template.state && snapshot.template.state.inputPolicy;
  return raw && typeof raw === "object" ? raw : null;
}

function windowRulesOf(snapshot) {
  const raw = snapshot && snapshot.template && snapshot.template.state && snapshot.template.state.windowRules;
  return Array.isArray(raw) ? raw : [];
}

function activeWorkspace(snapshot) {
  const value = snapshot && snapshot.workspaces ? Number(snapshot.workspaces.active) : 0;
  return Number.isFinite(value) && value >= 0 ? Math.trunc(value) : 0;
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

function providerState(provider) {
  if (!provider) return { label: "pending", className: "pending", value: "…" };
  if (provider.status === "ok") {
    return { label: "live", className: "ok", value: String(providerValue(provider) ?? "") };
  }
  if (provider.status === "error") {
    return { label: "error", className: "error", value: provider.error || "error" };
  }
  return { label: "pending", className: "pending", value: "…" };
}

function shortenedOutput(name) {
  let text = String(name || "").trim();
  if (!text) return "default output";
  text = text.replace(/^misty-drm-/i, "").replace(/^misty-/i, "");
  text = text.replace(/^EmbeddedDisplayPort-?(\d+)?/i, (_, n) => `eDP${n ? `-${n}` : ""}`);
  text = text.replace(/^HDMIA-?(\d+)?/i, (_, n) => `HDMI-A${n ? `-${n}` : ""}`);
  text = text.replace(/^HDMI-?(\d+)?/i, (_, n) => `HDMI${n ? `-${n}` : ""}`);
  text = text.replace(/^DP-?(\d+)?/i, (_, n) => `DP${n ? `-${n}` : ""}`);
  return text || "default output";
}

function windowCountFor(windows, workspace, activeWorkspace = workspace) {
  let count = 0;
  for (const win of windows) {
    if (win.workspace === workspace) count++;
    else if (
      (win.workspace === null || win.workspace === undefined) &&
      workspace === activeWorkspace
    ) {
      count++;
    }
  }
  return count;
}

const DAYS = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];

function pad2(value) {
  return String(value).padStart(2, "0");
}

function clockParts() {
  const now = new Date();
  return {
    hm: `${pad2(now.getHours())}:${pad2(now.getMinutes())}`,
    sec: `:${pad2(now.getSeconds())}`,
    date: `${DAYS[now.getDay()]} · ${MONTHS[now.getMonth()]} ${now.getDate()}`,
  };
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
        rootStyle.setProperty(cssVar, value);
      }
    }
  }
  const reduced = !!(snapshot && snapshot.motion && snapshot.motion.reducedMotion);
  document.documentElement.classList.toggle("reduce-motion", reduced);
  const rawQuality =
    snapshot &&
    snapshot.template &&
    snapshot.template.state &&
    snapshot.template.state.quality;
  const quality = ["full", "balanced", "minimal"].includes(rawQuality) ? rawQuality : "full";
  document.documentElement.dataset.quality = quality;
}

function applyWorkspaceTheme(index) {
  const meta = workspaceMeta(index);
  rootStyle.setProperty("--ws-accent", meta.accent);
  rootStyle.setProperty("--ws-accent-2", meta.accent2);
  rootStyle.setProperty("--ws-glow", meta.glowA);
}

let lastWorkspaceSyncedToTemplate = null;

function notifyTemplateWorkspace(realWorkspace) {
  if (realWorkspace === lastWorkspaceSyncedToTemplate) return;
  lastWorkspaceSyncedToTemplate = realWorkspace;
  w.template.command("workspace.sync", { index: realWorkspace }).catch((err) => {
    lastWorkspaceSyncedToTemplate = null;
    console.error("workspace sync failed", err);
  });
}

function requestTemplateWorkspaceSwitch(index) {
  return w.template.command("workspace.set", { index: Number(index) });
}

function errorMessage(err) {
  if (!err) return "unknown error";
  if (typeof err === "string") return err;
  if (err.code && err.message) return `${err.code}: ${err.message}`;
  if (err.message) return err.message;
  try {
    return JSON.stringify(err);
  } catch (_) {
    return "unknown error";
  }
}

const reduceMotion = () => document.documentElement.classList.contains("reduce-motion");

function flashClass(node, cls) {
  if (!node) return;
  node.classList.remove(cls);
  if (reduceMotion()) return;
  void node.offsetWidth;
  node.classList.add(cls);
}

function applyPanel(snapshot) {
  const refs = panelRefs;
  if (!refs) return;
  lastPanelSnapshot = snapshot;
  applyVisualContext(snapshot);
  currentLayout = layoutOf(snapshot);
  const windows = Array.isArray(snapshot.windows) ? snapshot.windows : [];
  const realWs = activeWorkspace(snapshot);
  notifyTemplateWorkspace(realWs);
  let displayWs = realWs;
  if (pendingWorkspace !== null) {
    if (realWs === pendingWorkspace) {
      pendingWorkspace = null;
      if (pendingTimer) clearTimeout(pendingTimer);
      pendingTimer = null;
    } else {
      displayWs = pendingWorkspace;
    }
  }
  if (displayWs !== currentWorkspace || !panelInitialized) {
    currentWorkspace = displayWs;
    applyWorkspaceTheme(displayWs);
    moveWorkspaceIndicator(displayWs);
    flashClass(refs.panel, "ws-changed");
    if (panelInitialized) {
      showPanelNotice(`Workspace ${workspaceNumber(displayWs)} · ${workspaceMeta(displayWs).name}`);
    }
  }
  updateWorkspaceButtons(refs.wsButtons, displayWs, windows);
  updatePanelLayoutUI();

  const active = windows.find((win) => win.active);
  activeWindowLabel = active
    ? active.title || active.appId || `Window ${active.id}`
    : windows.length > 0
      ? `${windows.length} window${windows.length === 1 ? "" : "s"} idle`
      : "No active window";
  refs.winTitle.textContent = activeWindowLabel;
  refs.winCount.textContent = String(windows.length);
  refs.winPill.classList.toggle("is-idle", !active);
  refs.winPill.classList.toggle("has-active", !!active);
  if (active) {
    const pal = appPalette(active.appId);
    refs.winDot.style.setProperty("--app-a", pal[0]);
    refs.winDot.style.setProperty("--app-b", pal[1]);
  }

  updatePanelStats(snapshot.stats);
  updatePanelLoad(snapshot.providers);

  const host = snapshot.host || {};
  const connected = (!host.bridge || host.bridge === "connected") && !host.error;
  refs.panel.classList.toggle("is-disconnected", !connected);
  refs.statusDot.title = connected ? "Misty bridge connected" : `Misty bridge: ${host.bridge || "disconnected"}${host.error ? ` · ${host.error}` : ""}`;

  panelInitialized = true;
  const clock = clockParts();
  refs.clockTime.textContent = clock.hm;
  refs.clockSec.textContent = clock.sec;
  refs.clockDate.textContent = clock.date;
}

let panelRefs = null;
let panelInitialized = false;
let lastPanelSnapshot = null;
let currentLayout = { mode: "columns", gap: 12 };
let currentWorkspace = 0;
let pendingWorkspace = null;
let pendingTimer = null;
let activeWindowLabel = "No active window";
let panelNoticeTimer = null;

function wireWorkspaceKeyNav(buttons, activate) {
  buttons.forEach((button, index) => {
    button.addEventListener("keydown", (ev) => {
      let next = null;
      if (ev.key === "ArrowRight" || ev.key === "ArrowDown") next = (index + 1) % buttons.length;
      else if (ev.key === "ArrowLeft" || ev.key === "ArrowUp") next = (index - 1 + buttons.length) % buttons.length;
      else if (ev.key === "Home") next = 0;
      else if (ev.key === "End") next = buttons.length - 1;
      else return;
      ev.preventDefault();
      const target = buttons[next];
      if (!target) return;
      target.focus();
      if (activate) activate(target);
    });
  });
}

function updateWorkspaceButtons(buttons, activeWs, windows) {
  for (const button of buttons) {
    const index = Number(button.dataset.ws);
    const meta = workspaceMeta(index);
    const count = windowCountFor(windows, index, activeWs);
    button.classList.toggle("active", index === activeWs);
    button.classList.toggle("used", count > 0);
    button.setAttribute("aria-selected", index === activeWs ? "true" : "false");
    button.title = `Workspace ${workspaceNumber(index)} · ${meta.name}${count > 0 ? ` · ${count} window${count === 1 ? "" : "s"}` : ""}`;
  }
}

function moveWorkspaceIndicator(activeWs) {
  const refs = panelRefs;
  if (!refs) return;
  const target = refs.wsButtons.find((btn) => Number(btn.dataset.ws) === activeWs) || refs.wsButtons[0];
  const strip = refs.strip;
  if (!target || !strip) return;
  const stripRect = strip.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  refs.indicator.style.width = `${targetRect.width}px`;
  refs.indicator.style.transform = `translateX(${targetRect.left - stripRect.left - strip.clientLeft}px)`;
}

function showPanelNotice(text, error = false) {
  const refs = panelRefs;
  if (!refs) return;
  refs.winPill.classList.add("is-notice");
  refs.winPill.classList.toggle("notice-error", !!error);
  refs.winTitle.textContent = text;
  if (panelNoticeTimer) clearTimeout(panelNoticeTimer);
  panelNoticeTimer = setTimeout(() => {
    panelNoticeTimer = null;
    if (!panelRefs) return;
    panelRefs.winPill.classList.remove("is-notice", "notice-error");
    panelRefs.winTitle.textContent = activeWindowLabel;
  }, 1500);
}

function panelRefreshSoon(delay = 120) {
  setTimeout(async () => {
    try {
      const snapshot = await w.invoke("state.snapshot");
      if (snapshot) applyPanel(snapshot);
    } catch (_) {}
  }, delay);
}

function updatePanelLayoutUI() {
  if (!panelRefs) return;
  const meta = MODE_META[currentLayout.mode] || MODE_META.columns;
  panelRefs.layoutIcon.replaceChildren(icon(meta.icon));
  panelRefs.layoutText.textContent = currentLayout.mode;
  panelRefs.layoutPill.title = `Layout: ${meta.label} — click to cycle`;
  panelRefs.gapValue.textContent = String(currentLayout.gap);
}

function updatePanelStats(stats) {
  const refs = panelRefs;
  if (!refs) return;
  const cpu = cpuPercent({ stats: stats || {} });
  refs.cpuValue.textContent = cpu === null ? "–" : `${cpu}%`;
  refs.cpuFill.style.width = `${cpu === null ? 0 : Math.min(100, cpu)}%`;
  const mem = memPercent({ stats: stats || {} });
  refs.memValue.textContent = mem === null ? "–" : `${mem}%`;
  refs.memFill.style.width = `${mem === null ? 0 : mem}%`;
}

function updatePanelLoad(providers) {
  const refs = panelRefs;
  if (!refs) return;
  const load = providerValue(providers && providers.loadavg);
  if (load === null) {
    refs.loadValue.textContent = "–";
    refs.loadValue.title = "Provider: loadavg";
  } else {
    const trimmed = load.trim();
    const first = trimmed.split(/\s+/)[0] || "–";
    refs.loadValue.textContent = first;
    refs.loadValue.title = `Provider loadavg: ${trimmed}`;
  }
}

function panelSwitchWorkspace(index) {
  if (index === currentWorkspace && pendingWorkspace === null) {
    return;
  }
  pendingWorkspace = index;
  if (pendingTimer) clearTimeout(pendingTimer);
  pendingTimer = setTimeout(() => {
    if (pendingWorkspace === index) {
      pendingWorkspace = null;
      pendingTimer = null;
      panelRefreshSoon(0);
    }
  }, 1400);
  if (lastPanelSnapshot) {
    currentWorkspace = -1;
    applyPanel(lastPanelSnapshot);
  }
  requestTemplateWorkspaceSwitch(index)
    .then(() => {
      panelRefreshSoon(140);
    })
    .catch((err) => {
      pendingWorkspace = null;
      if (pendingTimer) clearTimeout(pendingTimer);
      pendingTimer = null;
      if (lastPanelSnapshot) {
        currentWorkspace = -1;
        applyPanel(lastPanelSnapshot);
      }
      panelRefreshSoon(0);
      showPanelNotice(`Switch failed: ${errorMessage(err)}`, true);
    });
}

function renderPanel() {
  root.className = "panel-root";
  rootStyle.setProperty("--ws-accent", workspaceMeta(0).accent);
  rootStyle.setProperty("--ws-accent-2", workspaceMeta(0).accent2);
  rootStyle.setProperty("--ws-glow", workspaceMeta(0).glowA);

  const brandMark = el("span", { class: "brand-mark" }, [
    el("span", { class: "brand-mark-core" }),
    el("span", { class: "brand-mark-orbit" }),
  ]);
  const brand = el("div", { class: "brand" }, [
    brandMark,
    el("div", { class: "brand-copy" }, [
      el("span", { class: "brand-top", text: "MISTY" }),
      el("span", { class: "brand-bottom", text: "WebDesk" }),
    ]),
    el("span", { class: "status-dot", id: "panelStatus" }),
  ]);

  const strip = el("div", { class: "ws-strip", role: "tablist", "aria-label": "Workspaces" });
  const indicator = el("span", { class: "ws-indicator", "aria-hidden": "true" });
  strip.append(indicator);
  const wsButtons = [];
  for (const ws of WORKSPACES) {
    const button = el("button", {
      class: "ws-btn",
      type: "button",
      role: "tab",
      "data-ws": ws.id,
      "data-testid": `workspace-${ws.id}`,
      title: `Workspace ${workspaceNumber(ws.id)} · ${ws.name}`,
    }, [
      el("span", { class: "ws-num", text: String(ws.id) }),
      el("span", { class: "ws-used-dot", "aria-hidden": "true" }),
    ]);
    button.addEventListener("click", () => panelSwitchWorkspace(ws.id));
    strip.append(button);
    wsButtons.push(button);
  }
  wireWorkspaceKeyNav(wsButtons, (button) => panelSwitchWorkspace(Number(button.dataset.ws)));

  const layoutIcon = el("span", { class: "layout-icon" }, [icon(MODE_META.columns.icon)]);
  const layoutText = el("strong", { class: "layout-text", text: "columns" });
  const layoutPill = el("button", {
    class: "pill layout-pill",
    type: "button",
    "data-testid": "layout-mode",
    title: "Cycle layout mode",
  }, [
    layoutIcon,
    el("span", { class: "pill-copy" }, [
      el("span", { class: "pill-label", text: "Layout" }),
      layoutText,
    ]),
    icon("chevron", "ico pill-chevron"),
  ]);
  layoutPill.addEventListener("click", () => {
    const before = { ...currentLayout };
    const next = MODES[(MODES.indexOf(currentLayout.mode) + 1) % MODES.length];
    currentLayout = { ...currentLayout, mode: next };
    updatePanelLayoutUI();
    w.template
      .command("layout.cycle")
      .then(() => panelRefreshSoon(120))
      .catch((err) => {
        currentLayout = before;
        updatePanelLayoutUI();
        showPanelNotice(`Layout failed: ${errorMessage(err)}`, true);
      });
  });

  const gapValue = el("strong", { class: "gap-value", text: "12" });
  const gapDown = el("button", {
    class: "mini-btn",
    type: "button",
    "data-testid": "gap-down",
    title: "Decrease gap",
    "aria-label": "Decrease gap",
  }, [icon("minus")]);
  const gapUp = el("button", {
    class: "mini-btn",
    type: "button",
    "data-testid": "gap-up",
    title: "Increase gap",
    "aria-label": "Increase gap",
  }, [icon("plus")]);
  const gapControl = el("div", { class: "gap-control" }, [
    gapDown,
    el("span", { class: "gap-readout" }, [el("span", { class: "pill-label", text: "Gap" }), gapValue]),
    gapUp,
  ]);
  function changeGap(delta) {
    const before = currentLayout.gap;
    const next = Math.max(0, Math.min(48, currentLayout.gap + delta));
    if (next === before) return;
    currentLayout = { ...currentLayout, gap: next };
    updatePanelLayoutUI();
    w.template
      .command("layout.set", { mode: currentLayout.mode, gap: next })
      .then(() => panelRefreshSoon(120))
      .catch((err) => {
        currentLayout = { ...currentLayout, gap: before };
        updatePanelLayoutUI();
        showPanelNotice(`Layout failed: ${errorMessage(err)}`, true);
      });
  }
  gapDown.addEventListener("click", () => changeGap(-4));
  gapUp.addEventListener("click", () => changeGap(4));

  const winDot = el("span", { class: "win-pill-dot", "aria-hidden": "true" });
  const winTitle = el("span", { class: "win-pill-title", text: "No active window" });
  const winCount = el("span", { class: "win-pill-count", text: "0" });
  const winPill = el("div", { class: "win-pill is-idle", title: "Active window" }, [winDot, winTitle, winCount]);

  function meterCell(label, iconName, valueText) {
    const value = el("strong", { class: "stat-value", text: valueText });
    const fill = el("span", { class: "stat-fill" });
    const wrap = el("div", { class: "stat-cell" }, [
      el("div", { class: "stat-head" }, [icon(iconName, "ico stat-ico"), el("span", { class: "pill-label", text: label }), value]),
      el("div", { class: "stat-track" }, [fill]),
    ]);
    return { wrap, value, fill };
  }
  const cpuCell = meterCell("CPU", "cpu", "–");
  const memCell = meterCell("MEM", "memory", "–");
  const loadValue = el("strong", { class: "stat-value", text: "–" });
  const loadCell = el("div", { class: "stat-cell stat-load" }, [
    el("div", { class: "stat-head" }, [icon("activity", "ico stat-ico"), el("span", { class: "pill-label", text: "Load" }), loadValue]),
  ]);
  const statsStrip = el("div", { class: "stats-strip" }, [cpuCell.wrap, memCell.wrap, loadCell]);

  const clockTime = el("span", { class: "clock-time", text: "--:--" });
  const clockSec = el("span", { class: "clock-sec", text: ":--" });
  const clockDate = el("span", { class: "clock-date", text: "--- --" });
  const clock = el("div", { class: "clock" }, [
    el("div", { class: "clock-main" }, [clockTime, clockSec]),
    clockDate,
  ]);

  const overviewBtn = el("button", {
    class: "overview-btn",
    type: "button",
    "data-testid": "overview",
    title: "Open overview (launcher, windows, layout)",
  }, [icon("grid", "ico"), el("span", { text: "Overview" }), icon("chevron", "ico overview-chevron")]);

  const panel = el("header", { class: "panel" }, [
    brand,
    el("div", { class: "panel-divider" }),
    strip,
    el("div", { class: "panel-divider" }),
    layoutPill,
    gapControl,
    winPill,
    el("div", { class: "spacer" }),
    statsStrip,
    clock,
    overviewBtn,
  ]);
  root.replaceChildren(panel);

  panelRefs = {
    panel,
    strip,
    wsButtons,
    indicator,
    layoutIcon,
    layoutText,
    layoutPill,
    gapValue,
    winPill,
    winTitle,
    winCount,
    winDot,
    cpuValue: cpuCell.value,
    cpuFill: cpuCell.fill,
    memValue: memCell.value,
    memFill: memCell.fill,
    loadValue,
    clockTime,
    clockSec,
    clockDate,
    statusDot: brand.querySelector(".status-dot"),
  };

  overviewBtn.addEventListener("click", () => {
    w.surface.show("overlay").catch((err) => showPanelNotice(`Overview failed: ${errorMessage(err)}`, true));
  });

  window.addEventListener("resize", () => moveWorkspaceIndicator(currentWorkspace));
  if (typeof ResizeObserver !== "undefined") {
    const ro = new ResizeObserver(() => moveWorkspaceIndicator(currentWorkspace));
    ro.observe(strip);
  }

  const tick = () => {
    if (!panelRefs) return;
    const parts = clockParts();
    if (panelRefs.clockTime.textContent !== parts.hm) panelRefs.clockTime.textContent = parts.hm;
    if (panelRefs.clockSec.textContent !== parts.sec) panelRefs.clockSec.textContent = parts.sec;
    if (panelRefs.clockDate.textContent !== parts.date) panelRefs.clockDate.textContent = parts.date;
  };
  tick();
  setInterval(tick, 1000);

  w.onState((snapshot) => {
    if (snapshot) applyPanel(snapshot);
  });
  w.on("stats.reset", (stats) => {
    if (!stats) return;
    if (lastPanelSnapshot) lastPanelSnapshot = { ...lastPanelSnapshot, stats };
    updatePanelStats(stats);
  });
  w.on("providers.reset", (providers) => {
    if (!providers) return;
    if (lastPanelSnapshot) lastPanelSnapshot = { ...lastPanelSnapshot, providers };
    updatePanelLoad(providers);
  });
  w.on("surface.visibility", (event) => {
    document.documentElement.classList.toggle("surface-hidden", !(event && event.visible !== false));
  });
  w.ready
    .then((snapshot) => {
      if (snapshot) applyPanel(snapshot);
    })
    .catch(() => {});

  requestAnimationFrame(() => {
    const snap = w.snapshot && w.snapshot();
    if (snap) applyPanel(snap);
    else if (lastPanelSnapshot) applyPanel(lastPanelSnapshot);
    moveWorkspaceIndicator(currentWorkspace);
  });
}

// ---------------------------------------------------------------------------
// Overview overlay
// ---------------------------------------------------------------------------

let overlayRefs = null;
let overlayInitialized = false;
let lastOverlaySnapshot = null;
let overlayLayout = { mode: "columns", gap: 12 };
let overlayWorkspace = 0;
let overlayPendingWorkspace = null;
let overlayPendingTimer = null;
let overlayWindowSig = "";
let overlayProviderSig = "";
let overlayAppsSig = "";
let overlayApps = [];
let overlayProviders = {};
let overlayQuery = "";
let overlaySelectedApp = 0;

function overlayRefreshSoon(delay = 140) {
  setTimeout(async () => {
    try {
      const snapshot = await w.invoke("state.snapshot");
      if (snapshot) applyOverlay(snapshot);
    } catch (_) {}
  }, delay);
}

function hideOverlay() {
  w.surface.hide("overlay").catch(() => {});
}

function showToast(text, kind = "info") {
  if (!overlayRefs) return;
  const stack = overlayRefs.toasts;
  const toast = el("div", { class: `toast toast-${kind}`, text });
  stack.append(toast);
  while (stack.children.length > 4) stack.firstElementChild.remove();
  setTimeout(() => {
    toast.classList.add("leaving");
    setTimeout(() => toast.remove(), 260);
  }, 2200);
}

function overlaySwitchWorkspace(index, closeAfter = false) {
  if (pendingWorkspaceOverlayBusy()) return;
  const real = lastOverlaySnapshot ? activeWorkspace(lastOverlaySnapshot) : overlayWorkspace;
  if (index === real && !closeAfter) return;
  if (index === real && closeAfter) {
    hideOverlay();
    return;
  }
  overlayPendingWorkspace = index;
  if (overlayPendingTimer) clearTimeout(overlayPendingTimer);
  overlayPendingTimer = setTimeout(() => {
    if (overlayPendingWorkspace === index) {
      overlayPendingWorkspace = null;
      overlayPendingTimer = null;
      overlayRefreshSoon(0);
    }
  }, 1400);
  optimisticOverlayWorkspace(index);
  requestTemplateWorkspaceSwitch(index)
    .then(() => {
      if (closeAfter) setTimeout(hideOverlay, 130);
      overlayRefreshSoon(150);
    })
    .catch((err) => {
      overlayPendingWorkspace = null;
      if (overlayPendingTimer) clearTimeout(overlayPendingTimer);
      overlayPendingTimer = null;
      showToast(`Workspace switch failed: ${errorMessage(err)}`, "error");
      overlayRefreshSoon(0);
    });
}

function pendingWorkspaceOverlayBusy() {
  return overlayPendingWorkspace !== null;
}

async function moveWindowToWorkspace(winId, workspace) {
  try {
    await w.windows.moveToWorkspace(Number(winId), Number(workspace));
    showToast(`Moved to workspace ${workspaceNumber(Number(workspace))}`, "success");
    overlayRefreshSoon(160);
  } catch (err) {
    showToast(`Move failed: ${errorMessage(err)}`, "error");
    overlayRefreshSoon(0);
  }
}

function optimisticOverlayWorkspace(index) {
  if (!overlayRefs) return;
  overlayWorkspace = index;
  const meta = workspaceMeta(index);
  const ws = lastOverlaySnapshot ? lastOverlaySnapshot.workspaces : null;
  const windows = lastOverlaySnapshot && Array.isArray(lastOverlaySnapshot.windows) ? lastOverlaySnapshot.windows : [];
  updateOverlayWorkspaceTiles(index, windows, ws);
  overlayRefs.wsDot.style.setProperty("--ws-a", meta.accent);
  overlayRefs.wsDot.style.setProperty("--ws-b", meta.accent2);
  overlayRefs.wsChipName.textContent = meta.name;
  overlayRefs.wsChipIndex.textContent = workspaceNumber(index);
  rootStyle.setProperty("--ws-accent", meta.accent);
  rootStyle.setProperty("--ws-accent-2", meta.accent2);
  rootStyle.setProperty("--ws-glow", meta.glowA);
}

function updateOverlayWorkspaceTiles(activeWs, windows, wsState) {
  if (!overlayRefs) return;
  const used = new Set((wsState && wsState.used) || [activeWs]);
  for (const tile of overlayRefs.wsTiles) {
    const index = Number(tile.dataset.ws);
    const count = windowCountFor(windows, index, activeWs);
    tile.classList.toggle("active", index === activeWs);
    tile.classList.toggle("used", used.has(index) || count > 0);
    const countNode = tile.querySelector(".ws-tile-count");
    if (countNode) {
      countNode.textContent = count > 0 ? String(count) : "";
      countNode.classList.toggle("has-count", count > 0);
    }
    tile.setAttribute("aria-pressed", index === activeWs ? "true" : "false");
  }
}

function updateLayoutControls() {
  if (!overlayRefs) return;
  const activeMode = overlayLayout.mode;
  for (const button of overlayRefs.modeButtons) {
    const mode = button.dataset.mode;
    button.classList.toggle("active", mode === activeMode);
    button.setAttribute("aria-pressed", mode === activeMode ? "true" : "false");
  }
  const slider = overlayRefs.gapSlider;
  if (Number(slider.value) !== overlayLayout.gap) slider.value = String(overlayLayout.gap);
  overlayRefs.gapValue.textContent = `${overlayLayout.gap} px`;
  overlayRefs.layoutBadge.textContent = MODE_META[activeMode].label;
}

function updatePolicyLine(snapshot) {
  if (!overlayRefs) return;
  const policy = inputPolicyOf(snapshot);
  const rules = windowRulesOf(snapshot);
  const parts = [];
  if (policy) {
    const dragMods = Array.isArray(policy.dragMods) ? policy.dragMods.join("+") : "";
    const resizeMods = Array.isArray(policy.resizeMods) ? policy.resizeMods.join("+") : "";
    parts.push(`Drag ${dragMods ? `${dragMods}+` : ""}${policy.dragButton || "left"}`);
    parts.push(`Resize ${resizeMods ? `${resizeMods}+` : ""}${policy.resizeButton || "right"}`);
    parts.push(policy.clickToFocus === false ? "Focus: manual" : "Focus: click");
  }
  parts.push(`${rules.length} window rule${rules.length === 1 ? "" : "s"}`);
  overlayRefs.policyLine.textContent = parts.join("  ·  ");
}

function overlayCommand(name, payload, rollback) {
  w.template
    .command(name, payload)
    .then(() => overlayRefreshSoon(140))
    .catch((err) => {
      if (rollback) rollback();
      showToast(`Layout update failed: ${errorMessage(err)}`, "error");
      overlayRefreshSoon(0);
    });
}

function renderWindowActions(win) {
  const actions = el("div", { class: "win-actions" });
  const isFloat = win.floating !== null && win.floating !== undefined;

  function actBtn(iconName, title, className, handler) {
    const button = el("button", {
      class: `win-act ${className || ""}`.trim(),
      type: "button",
      title,
      "aria-label": title,
    }, [icon(iconName)]);
    button.addEventListener("click", (ev) => {
      ev.stopPropagation();
      handler();
    });
    return button;
  }

  async function action(message, fn) {
    try {
      await fn();
      showToast(message, "success");
      overlayRefreshSoon(160);
    } catch (err) {
      showToast(`${message} failed: ${errorMessage(err)}`, "error");
      overlayRefreshSoon(180);
    }
  }

  const floatTitle = isFloat ? "Return to tiling" : "Float this window";
  actions.append(
    actBtn(isFloat ? "tile" : "float", floatTitle, isFloat ? "is-on" : "", () => {
      const latest =
        (lastOverlaySnapshot &&
          Array.isArray(lastOverlaySnapshot.windows) &&
          lastOverlaySnapshot.windows.find((item) => item.id === win.id)) ||
        win;
      const patch = isFloat
        ? { floating: null }
        : {
            floating: {
              x: Number.isFinite(latest.x) ? Math.round(latest.x) : 0,
              y: Number.isFinite(latest.y) ? Math.round(latest.y) : 0,
              w: Number.isFinite(latest.w) && latest.w >= 1 ? Math.round(latest.w) : 480,
              h: Number.isFinite(latest.h) && latest.h >= 1 ? Math.round(latest.h) : 320,
            },
          };
      action(isFloat ? "Tiled window" : "Floating window", () => w.windows.setFlags(win.id, patch));
    }),
  );

  actions.append(
    actBtn("pin", win.alwaysOnTop ? "Unpin (allow below)" : "Always on top", win.alwaysOnTop ? "is-on" : "", () => {
      action(win.alwaysOnTop ? "Unpinned" : "Pinned on top", () =>
        w.windows.setFlags(win.id, { alwaysOnTop: !win.alwaysOnTop }),
      );
    }),
  );

  actions.append(
    actBtn("minimize", win.minimized ? "Restore window" : "Minimize", win.minimized ? "is-on" : "", () => {
      action(win.minimized ? "Window restored" : "Window minimized", () =>
        w.windows.setFlags(win.id, { minimized: !win.minimized }),
      );
    }),
  );

  const select = el("select", { class: "win-ws", title: "Move window to workspace", "aria-label": "Move window to workspace" });
  const allOption = el("option", { value: "all", text: "All" });
  select.append(allOption);
  for (const ws of WORKSPACES) {
    select.append(el("option", { value: String(ws.id), text: `WS ${ws.id}` }));
  }
  select.value = win.workspace === null || win.workspace === undefined ? "all" : String(win.workspace);
  select.addEventListener("click", (ev) => ev.stopPropagation());
  select.addEventListener("change", () => {
    const value = select.value;
    const targetLabel = value === "all" ? "all workspaces" : `workspace ${workspaceNumber(Number(value))}`;
    action(`Moved to ${targetLabel}`, () =>
      value === "all"
        ? w.windows.setFlags(win.id, { workspace: null })
        : w.windows.moveToWorkspace(win.id, Number(value)),
    );
  });
  actions.append(select);

  actions.append(
    actBtn("close", "Close window", "is-danger", () => {
      action("Window closed", () => w.windows.close(win.id));
    }),
  );
  return actions;
}

function renderWindowsCard(snapshot) {
  const refs = overlayRefs;
  if (!refs) return;
  const windows = Array.isArray(snapshot.windows) ? snapshot.windows : [];
  const sig = JSON.stringify(
    windows.map((win) => [
      win.id,
      win.title || "",
      win.appId || "",
      win.active ? 1 : 0,
      win.workspace ?? "all",
      win.floating === null || win.floating === undefined ? 0 : 1,
      win.minimized ? 1 : 0,
      win.alwaysOnTop ? 1 : 0,
      win.output || "",
    ]),
  );
  if (sig === overlayWindowSig) return;
  overlayWindowSig = sig;
  refs.windowsBadge.textContent = `${windows.length} open`;

  if (windows.length === 0) {
    refs.windowList.replaceChildren(
      el("div", { class: "empty-state" }, [
        icon("layers", "ico empty-ico"),
        el("div", { class: "empty-title", text: "Desk is clear" }),
        el("div", { class: "empty-sub", text: "Launch an app below, or press Super+T for a terminal." }),
      ]),
    );
    return;
  }

  refs.windowList.replaceChildren(
    ...windows.map((win, i) => {
      const app = win.appId || "app";
      const pal = appPalette(app);
      const avatar = el("span", { class: "win-avatar", text: appGlyph(app) });
      avatar.style.setProperty("--app-a", pal[0]);
      avatar.style.setProperty("--app-b", pal[1]);
      const tags = [];
      tags.push(shortenedOutput(win.output));
      tags.push(win.workspace === null || win.workspace === undefined ? "all workspaces" : `ws ${win.workspace}`);
      if (win.floating !== null && win.floating !== undefined) tags.push("floating");
      if (win.alwaysOnTop) tags.push("pinned");
      if (win.minimized) tags.push("minimized");
      const main = el("button", {
        class: "win-main",
        type: "button",
        title: "Focus window",
      }, [
        avatar,
        el("span", { class: "win-text" }, [
          el("span", { class: "win-title", text: win.title || `Window ${win.id}` }),
          el("span", { class: "win-meta", text: `${app}  ·  ${tags.join("  ·  ")}` }),
        ]),
      ]);
      main.addEventListener("click", async () => {
        try {
          await w.windows.focus(win.id);
          hideOverlay();
        } catch (err) {
          showToast(`Focus failed: ${errorMessage(err)}`, "error");
        }
      });
      const row = el("div", {
        class: `win-row${win.active ? " active" : ""}${win.minimized ? " minimized" : ""}`,
        draggable: "true",
        title: "Drag to a workspace tile to move this window",
      }, [main, renderWindowActions(win)]);
      row.style.setProperty("--j", String(i));
      row.addEventListener("dragstart", (ev) => {
        if (ev.target && ev.target.closest && ev.target.closest("button, select")) {
          ev.preventDefault();
          return;
        }
        if (ev.dataTransfer) {
          ev.dataTransfer.setData("text/plain", String(win.id));
          ev.dataTransfer.effectAllowed = "move";
        }
        row.classList.add("dragging");
      });
      row.addEventListener("dragend", () => row.classList.remove("dragging"));
      return row;
    }),
  );
}

function renderProviders(providersMap = overlayProviders) {
  const refs = overlayRefs;
  if (!refs) return;
  const providers = Object.values(providersMap || {});
  const sig = JSON.stringify(providers.map((p) => [p.id, p.status, p.error || "", providerValue(p)]));
  if (sig === overlayProviderSig) return;
  overlayProviderSig = sig;
  if (providers.length === 0) {
    refs.providerList.replaceChildren(
      el("div", { class: "empty-sub", text: "No providers declared in the template manifest." }),
    );
    return;
  }
  refs.providerList.replaceChildren(
    ...providers.map((provider) => {
      const state = providerState(provider);
      return el("div", { class: "provider-row" }, [
        el("span", { class: `provider-dot ${state.className}`, "aria-hidden": "true" }),
        el("span", { class: "provider-id", text: provider.id }),
        el("span", { class: "provider-value", text: state.value.trim().replace(/\s+/g, " ").slice(0, 48), title: state.value }),
        el("span", { class: "provider-kind", text: `${provider.kind}/${provider.format}` }),
      ]);
    }),
  );
}

function updateOverlayStats(stats) {
  const refs = overlayRefs;
  if (!refs) return;
  const cpu = cpuPercent({ stats: stats || {} });
  refs.cpuValue.textContent = cpu === null ? "–" : `${cpu}%`;
  refs.cpuFill.style.width = `${cpu === null ? 0 : Math.min(100, cpu)}%`;
  const mem = memPercent({ stats: stats || {} });
  refs.memValue.textContent = mem === null ? "–" : `${mem}%`;
  refs.memFill.style.width = `${mem === null ? 0 : mem}%`;
}

function updateOverlayLoad(providers) {
  const refs = overlayRefs;
  if (!refs) return;
  const load = providerValue(providers && providers.loadavg);
  if (load === null) {
    refs.loadValue.textContent = "–";
    refs.loadFill.style.width = "0%";
  } else {
    const trimmed = load.trim();
    const first = trimmed.split(/\s+/)[0] || "–";
    refs.loadValue.textContent = trimmed;
    const numeric = Number.parseFloat(first);
    const pct = Number.isFinite(numeric) ? Math.max(0, Math.min(100, Math.round((numeric / 4) * 100))) : 0;
    refs.loadFill.style.width = `${pct}%`;
  }
}

function updateOverlaySystem(snapshot) {
  const refs = overlayRefs;
  if (!refs) return;
  updateOverlayStats(snapshot.stats);
  updateOverlayLoad(snapshot.providers);

  const host = snapshot.host || {};
  const connected = (!host.bridge || host.bridge === "connected") && !host.error;
  refs.bridgeDot.classList.toggle("offline", !connected);
  refs.bridgeText.textContent = connected
    ? `Bridge connected  ·  host ${host.version || "?"}  ·  ${host.engine || "webkitgtk"}`
    : `Bridge ${host.bridge || "disconnected"}${host.error ? `  ·  ${host.error}` : ""}`;

  const outputs = Array.isArray(snapshot.outputs) ? snapshot.outputs : [];
  const activeOut = outputs.find((out) => out.active) || outputs[0];
  refs.outputValue.textContent = activeOut
    ? `${activeOut.w}×${activeOut.h} @ ${Number(activeOut.scale || 1).toFixed(2)}x`
    : "no output";
  refs.outputName.textContent = activeOut ? shortenedOutput(activeOut.name) : "—";
  refs.outputsValue.textContent = `${outputs.length} display${outputs.length === 1 ? "" : "s"}`;
}

function renderApps() {
  const refs = overlayRefs;
  if (!refs) return;
  const query = overlayQuery.trim().toLowerCase();
  const appsSig = JSON.stringify([
    overlayApps.map((app) => [app.id, app.name, app.exec]),
    query,
  ]);
  if (appsSig === overlayAppsSig) {
    highlightSelectedApp();
    return;
  }
  overlayAppsSig = appsSig;
  const apps = overlayApps.filter((app) => {
    if (!query) return true;
    const hay = [app.name, app.id, app.exec, Array.isArray(app.categories) ? app.categories.join(" ") : ""]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return hay.includes(query);
  });
  const selected = Math.max(0, Math.min(overlaySelectedApp, apps.length - 1));
  overlaySelectedApp = selected;
  refs.appList.replaceChildren();
  if (apps.length === 0) {
    refs.appList.append(el("div", { class: "empty-sub", text: "No matching apps." }));
    return;
  }
  apps.slice(0, 18).forEach((app, i) => {
    const pal = appPalette(app.id || app.name);
    const glyph = el("span", { class: "app-glyph", text: appGlyph(app.id || app.name) });
    glyph.style.setProperty("--app-a", pal[0]);
    glyph.style.setProperty("--app-b", pal[1]);
    const button = el("button", {
      class: `app-btn${i === selected ? " selected" : ""}`,
      type: "button",
      title: app.exec || app.id,
      "data-testid": `app-${app.id}`,
    }, [
      glyph,
      el("span", { class: "app-copy" }, [
        el("span", { class: "app-name", text: app.name || app.id }),
        el("span", { class: "app-exec", text: app.exec || app.id }),
      ]),
    ]);
    button.addEventListener("mouseenter", () => {
      if (overlaySelectedApp !== i) {
        overlaySelectedApp = i;
        highlightSelectedApp();
      }
    });
    button.addEventListener("click", () => launchApp(app));
    refs.appList.append(button);
  });
}

function highlightSelectedApp() {
  if (!overlayRefs) return;
  const buttons = [...overlayRefs.appList.querySelectorAll(".app-btn")];
  buttons.forEach((button, i) => button.classList.toggle("selected", i === overlaySelectedApp));
  const selected = buttons[overlaySelectedApp];
  if (selected && typeof selected.scrollIntoView === "function") {
    selected.scrollIntoView({ block: "nearest" });
  }
}

async function launchApp(app) {
  try {
    await w.apps.launch(app.id);
    hideOverlay();
  } catch (err) {
    showToast(`Launch failed: ${errorMessage(err)}`, "error");
  }
}

function applyOverlay(snapshot) {
  const refs = overlayRefs;
  if (!refs) return;
  lastOverlaySnapshot = snapshot;
  applyVisualContext(snapshot);
  overlayLayout = layoutOf(snapshot);
  updateLayoutControls();
  updatePolicyLine(snapshot);

  const windows = Array.isArray(snapshot.windows) ? snapshot.windows : [];
  const realWs = activeWorkspace(snapshot);
  notifyTemplateWorkspace(realWs);
  let displayWs = realWs;
  if (overlayPendingWorkspace !== null) {
    if (realWs === overlayPendingWorkspace) {
      overlayPendingWorkspace = null;
      if (overlayPendingTimer) clearTimeout(overlayPendingTimer);
      overlayPendingTimer = null;
    } else {
      displayWs = overlayPendingWorkspace;
    }
  }
  if (displayWs !== overlayWorkspace || !overlayInitialized) {
    overlayWorkspace = displayWs;
    optimisticOverlayWorkspace(displayWs);
  }
  updateOverlayWorkspaceTiles(displayWs, windows, snapshot.workspaces);

  const wsUsed = new Set((snapshot.workspaces && snapshot.workspaces.used) || [realWs]);
  refs.workspaceBadge.textContent = `${wsUsed.size} in use`;
  refs.wsChipName.textContent = workspaceMeta(displayWs).name;
  refs.wsChipIndex.textContent = workspaceNumber(displayWs);

  overlayApps = Array.isArray(snapshot.apps) ? snapshot.apps : [];
  overlayProviders = snapshot.providers || {};
  renderApps();
  renderWindowsCard(snapshot);
  renderProviders(overlayProviders);
  updateOverlaySystem(snapshot);

  refs.clockTime.textContent = clockParts().hm;
  refs.clockSec.textContent = clockParts().sec;
  refs.clockDate.textContent = clockParts().date;
  overlayInitialized = true;
}

function renderOverlay() {
  root.className = "overlay-root";
  const initialMeta = workspaceMeta(0);
  rootStyle.setProperty("--ws-accent", initialMeta.accent);
  rootStyle.setProperty("--ws-accent-2", initialMeta.accent2);
  rootStyle.setProperty("--ws-glow", initialMeta.glowA);

  const auroraA = el("div", { class: "ov-aura aura-a" });
  const auroraB = el("div", { class: "ov-aura aura-b" });
  const auroraC = el("div", { class: "ov-aura aura-c" });

  const brandMark = el("span", { class: "brand-mark lg" }, [
    el("span", { class: "brand-mark-core" }),
    el("span", { class: "brand-mark-orbit" }),
  ]);

  const wsDot = el("span", { class: "ov-ws-dot", "aria-hidden": "true" });
  const wsChipIndex = el("span", { class: "ov-ws-index", text: "00" });
  const wsChipName = el("span", { class: "ov-ws-name", text: "Core" });
  const wsChip = el("div", { class: "ov-ws-chip" }, [
    wsDot,
    el("span", { class: "pill-label", text: "Workspace" }),
    wsChipIndex,
    wsChipName,
  ]);

  const clockTime = el("span", { class: "ov-clock-time", text: "--:--" });
  const clockSec = el("span", { class: "ov-clock-sec", text: ":--" });
  const clockDate = el("span", { class: "ov-clock-date", text: "--- --" });
  const clockBox = el("div", { class: "ov-clock" }, [
    el("div", { class: "ov-clock-main" }, [clockTime, clockSec]),
    clockDate,
  ]);

  const closeBtn = el("button", {
    class: "ov-close",
    type: "button",
    title: "Close overview (Esc)",
    "aria-label": "Close overview",
  }, [icon("close"), el("span", { text: "Close" }), el("kbd", { text: "Esc" })]);
  closeBtn.addEventListener("click", hideOverlay);

  const header = el("header", { class: "ov-head" }, [
    el("div", { class: "ov-brand" }, [
      brandMark,
      el("div", { class: "ov-brand-copy" }, [
        el("span", { class: "eyebrow", text: "Misty / WebDesk" }),
        el("h1", { text: "Control Center" }),
      ]),
    ]),
    el("div", { class: "ov-head-right" }, [wsChip, clockBox, closeBtn]),
  ]);

  // Workspaces card
  const wsGrid = el("div", { class: "ov-ws-grid" });
  const wsTiles = [];
  for (const ws of WORKSPACES) {
    const tile = el("button", {
      class: "ws-tile",
      type: "button",
      "data-ws": ws.id,
      title: `Switch to ${workspaceNumber(ws.id)} · ${ws.name}`,
    }, [
      el("span", { class: "ws-tile-top" }, [
        el("span", { class: "ws-tile-index", text: workspaceNumber(ws.id) }),
        el("span", { class: "ws-used-dot", "aria-hidden": "true" }),
      ]),
      el("span", { class: "ws-tile-name", text: ws.name }),
      el("span", { class: "ws-tile-sub", text: ws.tagline }),
      el("span", { class: "ws-tile-count", "aria-hidden": "true" }),
    ]);
    tile.style.setProperty("--tile-a", ws.accent);
    tile.style.setProperty("--tile-b", ws.accent2);
    tile.style.setProperty("--j", String(ws.id));
    tile.addEventListener("click", () => overlaySwitchWorkspace(ws.id, true));
    tile.addEventListener("dragover", (ev) => {
      if (!ev.dataTransfer) return;
      ev.preventDefault();
      ev.dataTransfer.dropEffect = "move";
      tile.classList.add("drop-target");
    });
    tile.addEventListener("dragleave", () => tile.classList.remove("drop-target"));
    tile.addEventListener("drop", (ev) => {
      ev.preventDefault();
      tile.classList.remove("drop-target");
      const winId = Number(ev.dataTransfer && ev.dataTransfer.getData("text/plain"));
      if (!Number.isInteger(winId) || winId < 1) return;
      moveWindowToWorkspace(winId, ws.id);
    });
    wsTiles.push(tile);
    wsGrid.append(tile);
  }
  wireWorkspaceKeyNav(wsTiles, null);
  const workspaceBadge = el("span", { class: "card-badge", text: "0 in use" });
  const wsCard = el("section", { class: "card card-ws" }, [
    el("div", { class: "card-head" }, [
      el("div", { class: "card-title" }, [icon("layers", "ico card-ico"), el("h2", { text: "Workspaces" })]),
      workspaceBadge,
    ]),
    wsGrid,
  ]);
  wsCard.style.setProperty("--i", "0");

  // Windows card
  const windowList = el("div", { class: "win-list" });
  const windowsBadge = el("span", { class: "card-badge", text: "0 open" });
  const windowsCard = el("section", { class: "card card-windows" }, [
    el("div", { class: "card-head" }, [
      el("div", { class: "card-title" }, [icon("window", "ico card-ico"), el("h2", { text: "Open windows" })]),
      windowsBadge,
    ]),
    windowList,
  ]);
  windowsCard.style.setProperty("--i", "1");

  // Layout card
  const modeButtons = el("div", { class: "mode-grid" });
  const modeButtonsList = [];
  for (const mode of MODES) {
    const button = el("button", {
      class: `mode-btn${mode === "columns" ? " active" : ""}`,
      type: "button",
      "data-mode": mode,
      title: MODE_META[mode].hint,
    }, [icon(MODE_META[mode].icon, "ico mode-ico"), el("span", { class: "mode-label", text: MODE_META[mode].label })]);
    button.addEventListener("click", () => {
      if (overlayLayout.mode === mode) return;
      const before = { ...overlayLayout };
      overlayLayout = { ...overlayLayout, mode };
      updateLayoutControls();
      overlayCommand("layout.set", { mode, gap: overlayLayout.gap }, () => {
        overlayLayout = before;
        updateLayoutControls();
      });
    });
    modeButtonsList.push(button);
    modeButtons.append(button);
  }

  const gapSlider = el("input", {
    class: "gap-slider",
    type: "range",
    min: "0",
    max: "48",
    step: "4",
    value: "12",
    "aria-label": "Layout gap",
  });
  const gapValue = el("span", { class: "gap-value-pill", text: "12 px" });
  const gapMinus = el("button", { class: "mini-btn", type: "button", title: "Decrease gap", "aria-label": "Decrease gap" }, [icon("minus")]);
  const gapPlus = el("button", { class: "mini-btn", type: "button", title: "Increase gap", "aria-label": "Increase gap" }, [icon("plus")]);
  const layoutBadge = el("span", { class: "card-badge", text: "Columns" });
  const policyLine = el("div", { class: "policy-line", text: "Loading policy…" });

  function setGap(next, commit) {
    const value = Math.max(0, Math.min(48, Math.round(next / 4) * 4));
    if (value === overlayLayout.gap && !commit) {
      gapValue.textContent = `${value} px`;
      return;
    }
    const before = { ...overlayLayout };
    overlayLayout = { ...overlayLayout, gap: value };
    updateLayoutControls();
    if (commit) {
      overlayCommand("layout.set", { mode: overlayLayout.mode, gap: value }, () => {
        overlayLayout = before;
        updateLayoutControls();
      });
    }
  }
  gapSlider.addEventListener("input", () => setGap(Number(gapSlider.value), false));
  gapSlider.addEventListener("change", () => setGap(Number(gapSlider.value), true));
  gapMinus.addEventListener("click", () => {
    const before = overlayLayout.gap;
    setGap(overlayLayout.gap - 4, false);
    if (overlayLayout.gap !== before) {
      overlayCommand("layout.set", { mode: overlayLayout.mode, gap: overlayLayout.gap }, () => {
        overlayLayout = { ...overlayLayout, gap: before };
        updateLayoutControls();
      });
    }
  });
  gapPlus.addEventListener("click", () => {
    const before = overlayLayout.gap;
    setGap(overlayLayout.gap + 4, false);
    if (overlayLayout.gap !== before) {
      overlayCommand("layout.set", { mode: overlayLayout.mode, gap: overlayLayout.gap }, () => {
        overlayLayout = { ...overlayLayout, gap: before };
        updateLayoutControls();
      });
    }
  });

  const layoutCard = el("section", { class: "card card-layout" }, [
    el("div", { class: "card-head" }, [
      el("div", { class: "card-title" }, [icon("columns", "ico card-ico"), el("h2", { text: "Layout policy" })]),
      layoutBadge,
    ]),
    modeButtons,
    el("div", { class: "gap-row" }, [
      gapMinus,
      gapSlider,
      gapValue,
      gapPlus,
    ]),
    policyLine,
  ]);
  layoutCard.style.setProperty("--i", "3");

  // Launcher card
  const searchInput = el("input", {
    class: "search-input",
    id: "search",
    type: "text",
    placeholder: "Search apps — try Japanese IME input",
    autocomplete: "off",
    spellcheck: "false",
    "aria-label": "Search apps",
  });
  const searchWrap = el("div", { class: "search-wrap" }, [icon("search", "ico search-ico"), searchInput]);
  const appList = el("div", { class: "app-list" });
  searchInput.addEventListener("input", () => {
    overlayQuery = searchInput.value;
    overlaySelectedApp = 0;
    renderApps();
  });
  searchInput.addEventListener("keydown", (ev) => {
    if (ev.isComposing) return;
    if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
      ev.preventDefault();
      const buttons = [...appList.querySelectorAll(".app-btn")];
      if (buttons.length === 0) return;
      const delta = ev.key === "ArrowDown" ? 1 : -1;
      overlaySelectedApp = (overlaySelectedApp + delta + buttons.length) % buttons.length;
      highlightSelectedApp();
    } else if (ev.key === "Enter") {
      ev.preventDefault();
      const buttons = [...appList.querySelectorAll(".app-btn")];
      const selected = buttons[overlaySelectedApp] || buttons[0];
      if (selected) selected.click();
    }
  });
  const launcherCard = el("section", { class: "card card-launcher" }, [
    el("div", { class: "card-head" }, [
      el("div", { class: "card-title" }, [icon("search", "ico card-ico"), el("h2", { text: "Launcher" })]),
      el("span", { class: "card-badge", text: "Enter to launch" }),
    ]),
    searchWrap,
    appList,
    el("div", { class: "launcher-hint", text: "↑ ↓ navigate  ·  Enter launch  ·  Esc close" }),
  ]);
  launcherCard.style.setProperty("--i", "4");

  // System card
  function meterRow(iconName, label, initial) {
    const value = el("strong", { class: "meter-value", text: initial });
    const fill = el("span", { class: "meter-fill" });
    const row = el("div", { class: "meter-row" }, [
      el("div", { class: "meter-head" }, [
        el("span", { class: "meter-label" }, [icon(iconName, "ico meter-ico"), el("span", { text: label })]),
        value,
      ]),
      el("div", { class: "meter-track" }, [fill]),
    ]);
    return { row, value, fill };
  }
  const cpuMeter = meterRow("cpu", "Processor", "–");
  const memMeter = meterRow("memory", "Memory", "–");
  const loadMeter = meterRow("activity", "Load avg", "–");
  const outputValue = el("span", { class: "system-value", text: "—" });
  const outputName = el("span", { class: "system-key", text: "—" });
  const outputsValue = el("span", { class: "system-value", text: "—" });
  const systemCard = el("section", { class: "card card-system" }, [
    el("div", { class: "card-head" }, [
      el("div", { class: "card-title" }, [icon("cpu", "ico card-ico"), el("h2", { text: "System" })]),
      el("span", { class: "card-badge", text: "live" }),
    ]),
    cpuMeter.row,
    memMeter.row,
    loadMeter.row,
    el("div", { class: "system-grid" }, [
      el("div", { class: "system-item" }, [el("span", { class: "system-label", text: "Output" }), outputName, outputValue]),
      el("div", { class: "system-item" }, [el("span", { class: "system-label", text: "Displays" }), outputsValue]),
    ]),
  ]);
  systemCard.style.setProperty("--i", "5");

  // Providers card
  const providerList = el("div", { class: "provider-list" });
  const providerCard = el("section", { class: "card card-providers" }, [
    el("div", { class: "card-head" }, [
      el("div", { class: "card-title" }, [icon("activity", "ico card-ico"), el("h2", { text: "Providers" })]),
      el("span", { class: "card-badge", text: "manifest" }),
    ]),
    providerList,
  ]);
  providerCard.style.setProperty("--i", "2");

  const mainCol = el("div", { class: "ov-col ov-main" }, [wsCard, windowsCard, providerCard]);
  const sideCol = el("div", { class: "ov-col ov-side" }, [layoutCard, launcherCard, systemCard]);
  const columns = el("div", { class: "ov-columns" }, [mainCol, sideCol]);

  const bridgeDot = el("span", { class: "foot-dot", "aria-hidden": "true" });
  const bridgeText = el("span", { class: "foot-text", text: "Bridge…" });
  const footer = el("footer", { class: "ov-foot" }, [
    el("div", { class: "foot-hints" }, [
      el("span", {}, [el("kbd", { text: "Esc" }), " close"]),
      el("span", {}, [el("kbd", { text: "1–0" }), " jump workspace"]),
      el("span", {}, [el("kbd", { text: "/" }), " search"]),
    ]),
    el("div", { class: "foot-state" }, [bridgeDot, bridgeText]),
  ]);

  const toasts = el("div", { class: "toast-stack", "aria-live": "polite" });
  const overlay = el("div", { class: "overlay" }, [
    auroraA,
    auroraB,
    auroraC,
    el("div", { class: "ov-shell" }, [header, columns, footer]),
    toasts,
  ]);
  root.replaceChildren(overlay);

  overlayRefs = {
    overlay,
    wsTiles,
    workspaceBadge,
    windowsBadge,
    windowList,
    modeButtons: modeButtonsList,
    gapSlider,
    gapValue,
    layoutBadge,
    policyLine,
    searchInput,
    appList,
    cpuValue: cpuMeter.value,
    cpuFill: cpuMeter.fill,
    memValue: memMeter.value,
    memFill: memMeter.fill,
    loadValue: loadMeter.value,
    loadFill: loadMeter.fill,
    wsDot,
    wsChipIndex,
    wsChipName,
    clockTime,
    clockSec,
    clockDate,
    bridgeDot,
    bridgeText,
    outputValue,
    outputName,
    outputsValue,
    providerList,
    toasts,
  };

  window.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") {
      ev.preventDefault();
      hideOverlay();
      return;
    }
    const target = ev.target;
    const typing =
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable);
    if (typing) return;
    if (ev.key === "/" || ev.key === "k") {
      ev.preventDefault();
      searchInput.focus();
      return;
    }
    if (/^[0-9]$/.test(ev.key) && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
      ev.preventDefault();
      overlaySwitchWorkspace(Number(ev.key), true);
    }
  });

  const tick = () => {
    if (!overlayRefs) return;
    const parts = clockParts();
    if (overlayRefs.clockTime.textContent !== parts.hm) overlayRefs.clockTime.textContent = parts.hm;
    if (overlayRefs.clockSec.textContent !== parts.sec) overlayRefs.clockSec.textContent = parts.sec;
    if (overlayRefs.clockDate.textContent !== parts.date) overlayRefs.clockDate.textContent = parts.date;
  };
  tick();
  setInterval(tick, 1000);

  w.onState((snapshot) => {
    if (snapshot) applyOverlay(snapshot);
  });
  w.on("stats.reset", (stats) => {
    if (!stats) return;
    if (lastOverlaySnapshot) lastOverlaySnapshot = { ...lastOverlaySnapshot, stats };
    updateOverlayStats(stats);
  });
  w.on("providers.reset", (providers) => {
    if (!providers) return;
    overlayProviders = providers;
    if (lastOverlaySnapshot) lastOverlaySnapshot = { ...lastOverlaySnapshot, providers };
    renderProviders(overlayProviders);
    updateOverlayLoad(overlayProviders);
  });
  w.on("surface.visibility", (event) => {
    document.documentElement.classList.toggle("surface-hidden", !(event && event.visible !== false));
  });
  w.ready
    .then((snapshot) => {
      if (snapshot) applyOverlay(snapshot);
    })
    .catch(() => {});

  setTimeout(() => {
    try {
      searchInput.focus();
    } catch (_) {}
  }, 80);

  requestAnimationFrame(() => {
    const snap = w.snapshot && w.snapshot();
    if (snap) applyOverlay(snap);
    else if (lastOverlaySnapshot) applyOverlay(lastOverlaySnapshot);
  });
}

if (surfaceId === "overlay") {
  renderOverlay();
} else {
  renderPanel();
}
