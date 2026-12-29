// TypeScript source for templates/webdesk/lib/layout.js.
// Build with: npm run build:template
// WebDesk template policy lives here: layout mode/gap, input policy
// (drag/resize bindings), and declarative window rules. The Web UI sends
// high-level template events only.

type LayoutMode = "columns" | "grid" | "master";
type VisualQuality = "full" | "balanced" | "minimal";

interface LayoutState {
  mode: LayoutMode;
  gap: number;
}

interface LayoutPatch {
  mode?: unknown;
  gap?: unknown;
}

type ModKey = "logo" | "super" | "mod" | "ctrl" | "control" | "alt" | "shift";
type ButtonSpec = "left" | "middle" | "right" | number;

interface InputPolicy {
  clickToFocus: boolean;
  raiseOnClick: boolean;
  blurOnBackgroundClick: boolean;
  focusNewWindows: boolean;
  dragButton: ButtonSpec;
  dragMods: ModKey[];
  resizeButton: ButtonSpec;
  resizeMods: ModKey[];
}

type WindowRule = Record<string, unknown>;

interface PersistedState {
  mode: LayoutMode;
  gap: number;
  workspaceLayouts: Record<string, LayoutState>;
  inputPolicy: InputPolicy;
  windowRules: WindowRule[];
  quality: VisualQuality;
}

const MODES: LayoutMode[] = ["columns", "grid", "master"];
const QUALITIES: VisualQuality[] = ["full", "balanced", "minimal"];
const DEFAULT_QUALITY: VisualQuality = "full";
const DEFAULT_STATE: LayoutState = { mode: "columns", gap: 12 };

const DEFAULT_INPUT_POLICY: InputPolicy = {
  clickToFocus: true,
  raiseOnClick: true,
  blurOnBackgroundClick: true,
  focusNewWindows: true,
  dragButton: "left",
  dragMods: ["ctrl", "alt"],
  resizeButton: "right",
  resizeMods: ["ctrl", "alt"],
};

const ALLOWED_MODS: ModKey[] = ["logo", "super", "mod", "ctrl", "control", "alt", "shift"];
const ALLOWED_BUTTONS = ["left", "middle", "right"];
const RULE_KEYS = [
  "appId",
  "title",
  "cmd",
  "floating",
  "workspace",
  "alwaysOnTop",
  "minimized",
  "output",
  "fullscreen",
  "consumeCloseKeys",
];
const MAX_WINDOW_RULES = 64;
const MAX_WORKSPACE_LAYOUTS = 256;

function parseQuality(raw: unknown): VisualQuality | null {
  const value =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>).quality
      : raw;
  if (typeof value === "string" && (QUALITIES as string[]).includes(value)) {
    return value as VisualQuality;
  }
  return null;
}

function sanitizeLayout(raw: unknown): LayoutState {
  const out: LayoutState = { mode: DEFAULT_STATE.mode, gap: DEFAULT_STATE.gap };
  if (raw && typeof raw === "object") {
    const obj = raw as LayoutPatch;
    if (typeof obj.mode === "string" && (MODES as string[]).includes(obj.mode)) {
      out.mode = obj.mode as LayoutMode;
    }
    if (typeof obj.gap === "number" && Number.isFinite(obj.gap)) {
      out.gap = Math.max(0, Math.min(48, Math.round(obj.gap)));
    }
  }
  return out;
}

function sanitizeButton(value: unknown, fallback: ButtonSpec): ButtonSpec {
  if (typeof value === "string" && ALLOWED_BUTTONS.includes(value)) {
    return value as ButtonSpec;
  }
  if (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value > 0 &&
    value <= 0xffff
  ) {
    return value;
  }
  return fallback;
}

function sanitizeMods(value: unknown, fallback: ModKey[]): ModKey[] {
  if (!Array.isArray(value)) return fallback.slice();
  const out: ModKey[] = [];
  for (const item of value) {
    if (
      typeof item === "string" &&
      (ALLOWED_MODS as string[]).includes(item) &&
      !out.includes(item as ModKey)
    ) {
      out.push(item as ModKey);
    }
  }
  return out;
}

function sanitizeInputPolicy(raw: unknown, base: InputPolicy): InputPolicy {
  const out: InputPolicy = {
    ...base,
    dragMods: base.dragMods.slice(),
    resizeMods: base.resizeMods.slice(),
  };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const obj = raw as Record<string, unknown>;
  const boolKeys: Array<keyof InputPolicy> = [
    "clickToFocus",
    "raiseOnClick",
    "blurOnBackgroundClick",
    "focusNewWindows",
  ];
  for (const key of boolKeys) {
    if (typeof obj[key] === "boolean") {
      (out as unknown as Record<string, unknown>)[key] = obj[key];
    }
  }
  if ("dragButton" in obj) out.dragButton = sanitizeButton(obj.dragButton, out.dragButton);
  if ("resizeButton" in obj) {
    out.resizeButton = sanitizeButton(obj.resizeButton, out.resizeButton);
  }
  if ("dragMods" in obj) out.dragMods = sanitizeMods(obj.dragMods, out.dragMods);
  if ("resizeMods" in obj) out.resizeMods = sanitizeMods(obj.resizeMods, out.resizeMods);
  return out;
}

function sanitizeRules(raw: unknown): WindowRule[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_WINDOW_RULES) return null;
  const out: WindowRule[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
    const obj = entry as Record<string, unknown>;
    for (const key of Object.keys(obj)) {
      if (!RULE_KEYS.includes(key)) return null;
    }
    try {
      if (JSON.stringify(obj).length > 4096) return null;
    } catch (_) {
      return null;
    }
    out.push(obj);
  }
  return out;
}

function sanitizeWorkspaceLayouts(raw: unknown): Record<string, LayoutState> {
  const out: Record<string, LayoutState> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (Object.keys(out).length >= MAX_WORKSPACE_LAYOUTS) break;
    if (!/^(0|[1-9][0-9]*)$/.test(key)) continue;
    const index = Number(key);
    if (!Number.isSafeInteger(index) || index > 0xffffffff) continue;
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    out[String(index)] = sanitizeLayout(value);
  }
  return out;
}

const loadedRaw = Misty.loadState();
const loadedObj: Record<string, unknown> =
  loadedRaw && typeof loadedRaw === "object" && !Array.isArray(loadedRaw)
    ? (loadedRaw as Record<string, unknown>)
    : {};
const initialLayout = sanitizeLayout(loadedObj);
const initialRules = sanitizeRules(loadedObj.windowRules);

let state: PersistedState = {
  mode: initialLayout.mode,
  gap: initialLayout.gap,
  workspaceLayouts: sanitizeWorkspaceLayouts(loadedObj.workspaceLayouts),
  inputPolicy: sanitizeInputPolicy(loadedObj.inputPolicy, DEFAULT_INPUT_POLICY),
  windowRules: initialRules ?? [],
  quality: parseQuality(loadedObj.quality) ?? DEFAULT_QUALITY,
};
let currentWorkspace = 0;

function layoutForWorkspace(index: number): LayoutState {
  const override = state.workspaceLayouts[String(index)];
  return override
    ? { mode: override.mode, gap: override.gap }
    : { mode: state.mode, gap: state.gap };
}

function publish(): void {
  const workspaceLayouts: Record<string, LayoutState> = {};
  for (const key of Object.keys(state.workspaceLayouts).sort((a, b) => Number(a) - Number(b))) {
    const entry = state.workspaceLayouts[key];
    workspaceLayouts[key] = { mode: entry.mode, gap: entry.gap };
  }
  Misty.publishTemplateState({
    layout: layoutForWorkspace(currentWorkspace),
    workspace: currentWorkspace,
    workspaceLayouts,
    modes: MODES.slice(),
    inputPolicy: {
      ...state.inputPolicy,
      dragMods: state.inputPolicy.dragMods.slice(),
      resizeMods: state.inputPolicy.resizeMods.slice(),
    },
    windowRules: state.windowRules.map((rule) => ({ ...rule })),
    quality: state.quality,
  });
}

// ---------------------------------------------------------------------------
// Workspace policy
//
// Core keeps `workspace: null` as "visible on all workspaces". WebDesk assigns
// new windows to the currently active workspace unless a declarative window
// rule explicitly controls `workspace` for that window.
// ---------------------------------------------------------------------------
const MAX_WORKSPACE_INDEX = 0xffffffff;
let nextAssignmentToken = 0;
const pendingWorkspaceAssignments = new Map<number, { token: number; workspace: number }>();

function normalizeWorkspaceIndex(value: unknown): number | null {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > MAX_WORKSPACE_INDEX) {
    return null;
  }
  return n;
}

function workspaceFromPayload(payload: unknown): number | null {
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    const obj = payload as Record<string, unknown>;
    if ("index" in obj) return normalizeWorkspaceIndex(obj.index);
    if ("workspace" in obj) return normalizeWorkspaceIndex(obj.workspace);
    return null;
  }
  return normalizeWorkspaceIndex(payload);
}

function switchWorkspace(index: number): void {
  const normalized = normalizeWorkspaceIndex(index);
  if (normalized === null) return;
  currentWorkspace = normalized;
  Misty.setWorkspace(normalized);
  publish();
}

function syncWorkspace(index: number): void {
  const normalized = normalizeWorkspaceIndex(index);
  if (normalized !== null && normalized !== currentWorkspace) {
    currentWorkspace = normalized;
    publish();
    // Core already switched the active workspace; relayout with the corrected
    // workspace so visible windows are laid out without stale windows from the
    // previous workspace.
    Misty.relayout();
  }
}

function ruleHasWorkspaceAction(rule: WindowRule): boolean {
  return Object.prototype.hasOwnProperty.call(rule, "workspace");
}

function ruleMatchesWindow(rule: WindowRule, win: MistyWindow): boolean {
  const fields: Array<[string, string | undefined]> = [
    ["appId", win.appId],
    ["title", win.title],
    ["cmd", win.cmd],
  ];
  for (const [key, value] of fields) {
    if (!(key in rule)) continue;
    const raw = rule[key];
    const patterns =
      typeof raw === "string"
        ? [raw]
        : Array.isArray(raw)
          ? raw.filter((item): item is string => typeof item === "string")
          : [];
    if (patterns.length === 0) continue;
    const haystack = String(value || "").toLowerCase();
    if (!patterns.some((pattern) => haystack.includes(pattern.toLowerCase()))) {
      return false;
    }
  }
  return true;
}

function windowRuleControlsWorkspace(win: MistyWindow): boolean {
  return state.windowRules.some(
    (rule) => ruleHasWorkspaceAction(rule) && ruleMatchesWindow(rule, win),
  );
}

function scheduleWorkspaceAssignment(id: number, workspace: number, delayMs = 160): void {
  const token = ++nextAssignmentToken;
  pendingWorkspaceAssignments.set(id, { token, workspace });
  Misty.sleep(delayMs)
    .then(() => {
      const pending = pendingWorkspaceAssignments.get(id);
      if (!pending || pending.token !== token) return;
      pendingWorkspaceAssignments.delete(id);
      const win = (Misty.windows() || []).find((entry) => entry.id === id);
      if (!win) return;
      if (win.workspace !== null && win.workspace !== undefined) return;
      if (windowRuleControlsWorkspace(win)) return;
      Misty.setWindowFlags(id, { workspace: pending.workspace });
    })
    .catch(() => {
      const pending = pendingWorkspaceAssignments.get(id);
      if (pending && pending.token === token) pendingWorkspaceAssignments.delete(id);
    });
}

Misty.on("window-opened", (ev) => {
  if (!ev || typeof ev !== "object" || typeof ev.id !== "number") return;
  scheduleWorkspaceAssignment(ev.id, currentWorkspace);
});

Misty.on("window-updated", (ev) => {
  if (!ev || typeof ev !== "object" || typeof ev.id !== "number") return;
  const pending = pendingWorkspaceAssignments.get(ev.id);
  if (!pending) return;
  // Metadata just became available; wait a little longer so Core's window
  // rules can apply before deciding whether a default workspace is needed.
  scheduleWorkspaceAssignment(ev.id, pending.workspace, 180);
});

Misty.on("state-changed", (ev) => {
  if (!ev || typeof ev !== "object" || typeof ev.workspace !== "number") return;
  const ws = normalizeWorkspaceIndex(ev.workspace);
  if (ws === null || ws === currentWorkspace) return;
  currentWorkspace = ws;
  publish();
  if (typeof Misty.workspace !== "function") {
    Misty.relayout();
  }
});

Misty.on("window-closed", (ev) => {
  if (ev && typeof ev === "object" && typeof ev.id === "number") {
    pendingWorkspaceAssignments.delete(ev.id);
  }
});

(globalThis as unknown as {
  __webdeskWorkspace?: { set(index: number): void; sync(index: number): void; current(): number };
}).__webdeskWorkspace = {
  set: switchWorkspace,
  sync: syncWorkspace,
  current: () => currentWorkspace,
};

function persistAndRelayout(): void {
  Misty.saveState(state);
  Misty.relayout();
  publish();
}

function applyPatch(patch: unknown): boolean {
  if (!patch || typeof patch !== "object") return false;
  const obj = patch as LayoutPatch;
  const current = layoutForWorkspace(currentWorkspace);
  const next: LayoutState = { mode: current.mode, gap: current.gap };
  let changed = false;
  if (typeof obj.mode === "string" && (MODES as string[]).includes(obj.mode)) {
    if ((obj.mode as LayoutMode) !== next.mode) {
      next.mode = obj.mode as LayoutMode;
      changed = true;
    }
  }
  if (typeof obj.gap === "number" && Number.isFinite(obj.gap)) {
    const gap = Math.max(0, Math.min(48, Math.round(obj.gap)));
    if (gap !== next.gap) {
      next.gap = gap;
      changed = true;
    }
  }
  if (changed) state.workspaceLayouts[String(currentWorkspace)] = next;
  return changed;
}

Misty.on("template-event", (ev) => {
  if (!ev || typeof ev !== "object") return;
  if (ev.name === "layout.cycle") {
    const current = layoutForWorkspace(currentWorkspace);
    const idx = MODES.indexOf(current.mode);
    state.workspaceLayouts[String(currentWorkspace)] = {
      mode: MODES[(idx + 1) % MODES.length],
      gap: current.gap,
    };
    persistAndRelayout();
  } else if (ev.name === "layout.set") {
    if (applyPatch(ev.payload)) {
      persistAndRelayout();
    } else {
      publish();
    }
  } else if (ev.name === "layout.get") {
    publish();
  } else if (ev.name === "input.policy.set") {
    state.inputPolicy = sanitizeInputPolicy(ev.payload, state.inputPolicy);
    Misty.setInputPolicy(state.inputPolicy);
    Misty.saveState(state);
    publish();
  } else if (ev.name === "window.rules.set") {
    const rules = sanitizeRules(ev.payload);
    if (rules !== null) {
      state.windowRules = rules;
      Misty.setWindowRules(rules);
      Misty.saveState(state);
    }
    publish();
  } else if (ev.name === "ui.quality.set") {
    const quality = parseQuality(ev.payload);
    if (quality !== null) {
      state.quality = quality;
      Misty.saveState(state);
    }
    publish();
  } else if (ev.name === "workspace.set") {
    const index = workspaceFromPayload(ev.payload);
    if (index !== null) switchWorkspace(index);
  } else if (ev.name === "workspace.sync") {
    const index = workspaceFromPayload(ev.payload);
    if (index !== null) syncWorkspace(index);
  }
});

function layoutFor(windows: MistyWindow[], output: MistyOutput | undefined): MistyPlacement[] {
  if (windows.length === 0) return [];
  const layout = layoutForWorkspace(currentWorkspace);
  if (layout.mode === "grid") {
    return Misty.layout.grid(windows, output, {
      gap: layout.gap,
      cols: Math.max(1, Math.ceil(Math.sqrt(windows.length))),
    });
  }
  if (layout.mode === "master") {
    return Misty.layout.masterStack(windows, output, { gap: layout.gap });
  }
  return Misty.layout.columns(windows, output, { gap: layout.gap });
}

function layoutAll(
  windows: MistyWindow[] | undefined,
  focusedOutput: MistyOutput | undefined,
  outputs: MistyOutput[] | undefined,
): MistyPlacement[] {
  const list = Array.isArray(windows) ? windows : [];
  if (list.length === 0) return [];

  let activeWorkspace = currentWorkspace;
  if (typeof Misty.workspace === "function") {
    try {
      const coreWorkspace = normalizeWorkspaceIndex(Misty.workspace());
      if (coreWorkspace !== null) {
        activeWorkspace = coreWorkspace;
        currentWorkspace = coreWorkspace;
      }
    } catch (_) {}
  }

  // Core's layout input can include windows from the previous workspace in
  // older cores; lay out only windows visible on the active workspace and emit
  // hidden placements for the rest so Core hides them and never sizes the
  // current workspace's windows using stale window counts.
  const visible: MistyWindow[] = [];
  const hiddenPlacements: MistyPlacement[] = [];
  for (const win of list) {
    const ws = win.workspace;
    const belongs =
      ws === null || ws === undefined || Number(ws) === activeWorkspace;
    if (belongs) {
      visible.push(win);
    } else {
      const x = Number.isFinite(win.x) ? Number(win.x) : 0;
      const y = Number.isFinite(win.y) ? Number(win.y) : 0;
      const w = Number.isFinite(win.w) && Number(win.w) >= 1 ? Number(win.w) : 1;
      const h = Number.isFinite(win.h) && Number(win.h) >= 1 ? Number(win.h) : 1;
      hiddenPlacements.push({ id: win.id, x, y, w, h, hidden: true } as MistyPlacement);
    }
  }
  if (visible.length === 0) return hiddenPlacements;

  const outputList = Array.isArray(outputs) && outputs.length > 0
    ? outputs
    : focusedOutput
      ? [focusedOutput]
      : [];
  const byName = new Map<string, MistyOutput>();
  for (const out of outputList) {
    if (out && typeof out.name === "string") byName.set(out.name, out);
  }
  const fallbackName = focusedOutput && typeof focusedOutput.name === "string"
    ? focusedOutput.name
    : outputList[0]?.name ?? "";

  const groups = new Map<string, MistyWindow[]>();
  for (const win of visible) {
    let name =
      typeof win.output === "string" && byName.has(win.output) ? win.output : fallbackName;
    if (!byName.has(name) && byName.size > 0) {
      name = outputList[0].name;
    }
    const group = groups.get(name) ?? [];
    group.push(win);
    groups.set(name, group);
  }

  const placements: MistyPlacement[] = [];
  for (const [outputName, group] of groups) {
    const output = byName.get(outputName) ?? focusedOutput;
    const computed = layoutFor(group, output);
    for (const placement of computed) {
      placements.push({ ...placement, output: outputName || placement.output });
    }
  }
  return placements.concat(hiddenPlacements);
}

(globalThis as { __misty_on_layout?: typeof layoutAll }).__misty_on_layout = layoutAll;

// Apply persisted policy to the compositor on load, then publish state.
Misty.setInputPolicy(state.inputPolicy);
if (state.windowRules.length > 0) {
  Misty.setWindowRules(state.windowRules);
}
publish();
