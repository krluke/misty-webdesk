// Reactive workspace-aware desktop backdrop.
// Uses only the baseline read-only state snapshot (no privileged methods).

import { createWebdesk } from "./sdk.js";
import { WORKSPACES, workspaceMeta, workspaceNumber } from "./workspaces.js";

const w = createWebdesk();
const palettesRoot = document.getElementById("palettes");
const refsSweep = document.getElementById("sweep");
const hudIndex = document.getElementById("hudIndex");
const hudName = document.getElementById("hudName");
const hudMeta = document.getElementById("hudMeta");
const hudTitle = document.getElementById("hudTitle");
const hudPulse = document.getElementById("hudPulse");
const rootStyle = document.documentElement.style;

const palettes = new Map();
for (const ws of WORKSPACES) {
  const palette = document.createElement("div");
  palette.className = "palette ws-" + ws.id;
  palette.dataset.ws = String(ws.id);
  palette.style.setProperty("--base", ws.base);
  palette.style.setProperty("--deep", ws.deep);
  palette.style.setProperty("--glow-a", ws.glowA);
  palette.style.setProperty("--glow-b", ws.glowB);
  palette.style.setProperty("--glow-c", ws.glowC);
  palette.style.setProperty("--ws-accent", ws.accent);

  const glow1 = document.createElement("div");
  glow1.className = "glow g1";
  const glow2 = document.createElement("div");
  glow2.className = "glow g2";
  const glow3 = document.createElement("div");
  glow3.className = "glow g3";
  const halo = document.createElement("div");
  halo.className = "halo";
  const mark = document.createElement("div");
  mark.className = "mark";
  mark.textContent = workspaceNumber(ws.id);
  palette.append(glow1, glow2, glow3, halo, mark);
  palettesRoot.append(palette);
  palettes.set(ws.id, palette);
}

let currentWs = null;
let lastMeta = "";
let lastReduced = null;

function restartClass(node, cls) {
  node.classList.remove(cls);
  // Force a style flush so re-adding the class restarts the keyframes.
  void node.offsetWidth;
  node.classList.add(cls);
}

function updateMeta(snapshot, activeWs) {
  const windows = Array.isArray(snapshot.windows) ? snapshot.windows : [];
  const onWorkspace = windows.filter(
    (win) => win.workspace === null || win.workspace === undefined || win.workspace === activeWs,
  );
  const active = windows.find((win) => win.active);
  const outputs = Array.isArray(snapshot.outputs) ? snapshot.outputs : [];
  const output = outputs.find((out) => out.active) || outputs[0];
  const bits = [];
  if (active) {
    bits.push(active.title || active.appId || `window ${active.id}`);
  } else if (onWorkspace.length > 0) {
    bits.push(`${onWorkspace.length} window${onWorkspace.length === 1 ? "" : "s"}`);
  } else {
    bits.push("No open windows");
  }
  if (onWorkspace.length > 1 && active) {
    bits.push(`${onWorkspace.length} windows`);
  }
  if (output && Number.isFinite(output.w) && Number.isFinite(output.h)) {
    bits.push(`${output.w}×${output.h}`);
  }
  return bits.join("  ·  ");
}

function apply(snapshot) {
  if (!snapshot || typeof snapshot !== "object") return;
  const wsState = snapshot.workspaces || {};
  const active = Number.isFinite(Number(wsState.active)) ? Math.abs(Math.trunc(Number(wsState.active))) : 0;
  const meta = workspaceMeta(active);
  const reduced = !!(snapshot.motion && snapshot.motion.reducedMotion);
  if (reduced !== lastReduced) {
    lastReduced = reduced;
    document.documentElement.classList.toggle("reduce-motion", reduced);
  }
  const rawQuality =
    snapshot &&
    snapshot.template &&
    snapshot.template.state &&
    snapshot.template.state.quality;
  const quality = ["full", "balanced", "minimal"].includes(rawQuality) ? rawQuality : "full";
  if (document.documentElement.dataset.quality !== quality) {
    document.documentElement.dataset.quality = quality;
  }

  if (active !== currentWs) {
    const previous = currentWs;
    currentWs = active;
    for (const [id, palette] of palettes) {
      palette.classList.toggle("active", id === active);
    }
    rootStyle.setProperty("--ws-accent", meta.accent);
    rootStyle.setProperty("--ws-accent-2", meta.accent2);
    hudIndex.textContent = workspaceNumber(active);
    hudName.textContent = meta.name;
    if (previous !== null && !reduced) {
      restartClass(refsSweep, "play");
      restartClass(hudTitle, "pop");
      restartClass(hudPulse, "flash");
    } else if (previous !== null) {
      hudTitle.classList.remove("pop");
      refsSweep.classList.remove("play");
    }
  }

  const metaText = updateMeta(snapshot, active);
  if (metaText && metaText !== lastMeta) {
    lastMeta = metaText;
    hudMeta.textContent = metaText;
  }
}

w.onState((snapshot) => {
  if (!snapshot) return;
  apply(snapshot);
});
w.ready
  .then((snapshot) => {
    if (snapshot) apply(snapshot);
  })
  .catch(() => {});
