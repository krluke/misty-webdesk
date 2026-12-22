// TypeScript source for templates/webdesk/lib/layout.js.
// Build with: npm run build:template
// WebDesk template policy lives here: layout mode/gap, input policy
// (drag/resize bindings), and declarative window rules. The Web UI sends
// high-level template events only.

type LayoutMode = "columns" | "grid" | "master";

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
  inputPolicy: InputPolicy;
  windowRules: WindowRule[];
}

const MODES: LayoutMode[] = ["columns", "grid", "master"];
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
  inputPolicy: sanitizeInputPolicy(loadedObj.inputPolicy, DEFAULT_INPUT_POLICY),
  windowRules: initialRules ?? [],
};

function publish(): void {
  Misty.publishTemplateState({
    layout: { mode: state.mode, gap: state.gap },
    modes: MODES.slice(),
    inputPolicy: {
      ...state.inputPolicy,
      dragMods: state.inputPolicy.dragMods.slice(),
      resizeMods: state.inputPolicy.resizeMods.slice(),
    },
    windowRules: state.windowRules.map((rule) => ({ ...rule })),
  });
}

function persistAndRelayout(): void {
  Misty.saveState(state);
  Misty.relayout();
  publish();
}

function applyPatch(patch: unknown): boolean {
  if (!patch || typeof patch !== "object") return false;
  const obj = patch as LayoutPatch;
  let changed = false;
  if (typeof obj.mode === "string" && (MODES as string[]).includes(obj.mode)) {
    state.mode = obj.mode as LayoutMode;
    changed = true;
  }
  if (typeof obj.gap === "number" && Number.isFinite(obj.gap)) {
    const gap = Math.max(0, Math.min(48, Math.round(obj.gap)));
    if (gap !== state.gap) {
      state.gap = gap;
      changed = true;
    }
  }
  return changed;
}

Misty.on("template-event", (ev) => {
  if (!ev || typeof ev !== "object") return;
  if (ev.name === "layout.cycle") {
    const idx = MODES.indexOf(state.mode);
    state.mode = MODES[(idx + 1) % MODES.length];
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
  }
});

function layoutFor(windows: MistyWindow[], output: MistyOutput | undefined): MistyPlacement[] {
  if (windows.length === 0) return [];
  if (state.mode === "grid") {
    return Misty.layout.grid(windows, output, {
      gap: state.gap,
      cols: Math.max(1, Math.ceil(Math.sqrt(windows.length))),
    });
  }
  if (state.mode === "master") {
    return Misty.layout.masterStack(windows, output, { gap: state.gap });
  }
  return Misty.layout.columns(windows, output, { gap: state.gap });
}

function layoutAll(
  windows: MistyWindow[] | undefined,
  focusedOutput: MistyOutput | undefined,
  outputs: MistyOutput[] | undefined,
): MistyPlacement[] {
  const list = Array.isArray(windows) ? windows : [];
  if (list.length === 0) return [];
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
  for (const win of list) {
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
  return placements;
}

(globalThis as { __misty_on_layout?: typeof layoutAll }).__misty_on_layout = layoutAll;

// Apply persisted policy to the compositor on load, then publish state.
Misty.setInputPolicy(state.inputPolicy);
if (state.windowRules.length > 0) {
  Misty.setWindowRules(state.windowRules);
}
publish();
