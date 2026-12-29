/**
 * Misty Compositor template JS API (TypeScript declarations for WebDesk
 * template code). Only the subset commonly used by templates is modelled;
 * see Misty Compositor `docs/js-api.md` for the full contract.
 */

type MistyLayoutMode = "columns" | "grid" | "master";

interface MistyWindow {
  id: number;
  title?: string;
  appId?: string;
  cmd?: string;
  pid?: number;
  x11?: boolean;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  output?: string;
  active?: boolean;
  hovered?: boolean;
  maximized?: boolean;
  fullscreen?: boolean;
  hidden?: boolean;
  hiddenBy?: "js" | "wm";
  minimized?: boolean;
  alwaysOnTop?: boolean;
  workspace?: number | null;
  floating?: MistyRect | null;
}

interface MistyRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface MistyOutput {
  name: string;
  x?: number;
  y?: number;
  active?: boolean;
  w: number;
  h: number;
  scale?: number;
  usableX?: number;
  usableY?: number;
  usableW?: number;
  usableH?: number;
  sceneId?: number | null;
}

interface MistyPlacement {
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
  output?: string;
  hidden?: boolean;
  z?: number;
  bufW?: number;
  bufH?: number;
  minW?: number;
  minH?: number;
  maxW?: number;
  maxH?: number;
  /** Clip rendering and pointer hit-testing to this output-local logical rect. */
  clip?: { x: number; y: number; w: number; h: number };
  /** false = display-only preview (no pointer hit-testing / click focus). */
  interactive?: boolean;
  /** Park position (output-local) remembered while hidden for unhide animation. */
  park?: { x: number; y: number };
}

interface MistyTransitionRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface MistyTransitionSpec {
  duration?: number;
  easing?: string;
  fade?: boolean;
  slide?: boolean;
  /** Output-local start rectangle (open/move/zoom). */
  from?: MistyTransitionRect;
  /** "immediate" (default) | "defer" (defer configure until zoom completes). */
  resize?: "immediate" | "defer";
}

interface MistyLayoutOptions {
  gap?: number;
  margin?: number;
  cols?: number;
  rows?: number;
  ratio?: number;
}

interface MistyLayoutCell extends MistyRect {
  col: number;
  row: number;
}

interface MistyLayoutApi {
  fullscreen(
    windows: MistyWindow[],
    output: MistyOutput | undefined,
    opts?: MistyLayoutOptions,
  ): MistyPlacement[];
  rows(
    windows: MistyWindow[],
    output: MistyOutput | undefined,
    opts?: MistyLayoutOptions,
  ): MistyPlacement[];
  columns(
    windows: MistyWindow[],
    output: MistyOutput | undefined,
    opts?: MistyLayoutOptions,
  ): MistyPlacement[];
  grid(
    windows: MistyWindow[],
    output: MistyOutput | undefined,
    opts?: MistyLayoutOptions,
  ): MistyPlacement[];
  masterStack(
    windows: MistyWindow[],
    output: MistyOutput | undefined,
    opts?: MistyLayoutOptions,
  ): MistyPlacement[];
  cell(
    col: number,
    row: number,
    opts: MistyLayoutOptions,
    output: MistyOutput | undefined,
  ): MistyRect;
  cells(opts: MistyLayoutOptions, output: MistyOutput | undefined): MistyLayoutCell[];
}

interface MistyInputPolicy {
  clickToFocus?: boolean;
  raiseOnClick?: boolean;
  blurOnBackgroundClick?: boolean;
  focusNewWindows?: boolean;
  dragButton?: "left" | "middle" | "right" | number;
  dragMods?: string[];
  resizeButton?: "left" | "middle" | "right" | number;
  resizeMods?: string[];
}

interface MistyWindowFlags {
  floating?: MistyRect | null;
  minimized?: boolean;
  alwaysOnTop?: boolean;
  workspace?: number | null;
}

interface MistyWindowRule {
  appId?: string | string[];
  title?: string | string[];
  cmd?: string | string[];
  floating?: boolean | null | MistyRect;
  workspace?: number | null;
  alwaysOnTop?: boolean;
  minimized?: boolean;
  output?: string | null;
  fullscreen?: boolean;
  consumeCloseKeys?: boolean;
}

interface MistyKeybind {
  mods: string[];
  code: number;
  action: string;
  repeat?: boolean;
}

interface MistyThemePatch {
  dark?: boolean;
  accent?: string;
  text?: string;
  muted?: string;
  background?: string;
  panel?: string;
  panelAlt?: string;
  border?: string;
  radius?: number | string;
  font?: string;
  fonts?: Record<string, string>;
  textScale?: number;
}

interface MistyLayerSpec {
  html: string;
  anchor?: "top" | "bottom" | "left" | "right";
  size?: number;
  input?: boolean;
  z?: number;
}

interface MistyTileSpec {
  html: string;
  rect: { x: number; y: number; w: number; h: number };
  input?: boolean;
  z?: number;
}

interface MistyTimelineTrack {
  output?: string;
  layer?: string;
  tile?: string;
  decoration?: number;
  selector: string;
  prop: string;
  from?: number;
  to?: number;
  unit?: string;
  duration?: number;
  durationMs?: number;
  delay?: number;
  delayMs?: number;
  easing?: string;
}

interface MistyTimelineSpec {
  id?: string;
  tracks: MistyTimelineTrack[];
}

interface MistyTemplateEvent {
  type?: string;
  name?: string;
  payload?: unknown;
  id?: number;
  workspace?: number;
  index?: number;
}

interface MistyTemplateEventMap {
  key: { name: string };
  mark: { name: string };
  "window-opened": { id: number; title?: string; appId?: string; pid?: number; cmd?: string };
  "window-closed": { id: number };
  "window-updated": {
    id: number;
    title?: string;
    appId?: string;
    maximized?: boolean;
    fullscreen?: boolean;
  };
  "window-focused": { id: number };
  "window-tagged": { id: number; tag?: string };
  "window-described": { id: number; description?: string };
  "window-drag-drop": { id: number; x: number; y: number };
  "template-event": { name: string; payload?: unknown };
  "template-state": {
    template?: string;
    revision: number;
    state: unknown;
  };
  "template-reloaded": { template?: string };
  "theme-changed": { scope: string; theme: unknown };
  "state-changed": { appliedSeq?: number; domains?: string[]; workspace?: number };
  "timeline-done": { id: string };
  [event: string]: MistyTemplateEvent;
}

interface MistyElementEvent {
  type: "element";
  kind: "click" | "enter" | "leave" | "focus" | "blur";
  tag?: string;
  id?: string;
  x?: number;
  y?: number;
  output?: string;
  sceneId?: number | null;
}

interface MistyApi {
  layout: MistyLayoutApi;

  loadState<T = Record<string, unknown>>(): T | null;
  saveState(state: unknown): Promise<boolean>;
  publishTemplateState(state: unknown): Promise<boolean>;
  relayout(): Promise<boolean>;

  windows(): MistyWindow[];
  outputs(): MistyOutput[];
  output(): MistyOutput | undefined;
  workspace(): number;

  sleep(ms: number): Promise<void>;
  setInterval(fn: () => void, ms: number): () => void;
  onFrame(cb: (now: number) => void): () => void;

  setInputPolicy(policy: MistyInputPolicy): Promise<boolean>;
  setWindowRules(rules: MistyWindowRule[]): Promise<boolean>;
  setWindowFlags(id: number, flags: MistyWindowFlags): Promise<boolean>;
  setWorkspace(index: number): Promise<boolean>;
  setKeybinds(keybinds: MistyKeybind[]): Promise<boolean>;

  setTheme(patch: MistyThemePatch): Promise<boolean>;
  setThemeFor(output: string, patch: MistyThemePatch): Promise<boolean>;
  setOverlay(html: string): Promise<boolean>;
  setOverlayFor(output: string, html: string): Promise<boolean>;
  setLayer(id: string, spec: MistyLayerSpec | null): Promise<boolean>;
  setLayerFor(output: string, id: string, spec: MistyLayerSpec | null): Promise<boolean>;
  setTile(id: string, spec: MistyTileSpec | null): Promise<boolean>;
  setTileFor(output: string, id: string, spec: MistyTileSpec | null): Promise<boolean>;
  timeline(spec: MistyTimelineSpec): Promise<void>;
  cancelTimeline(id: string): Promise<boolean>;
  reducedMotion(): boolean;

  on<K extends keyof MistyTemplateEventMap>(
    type: K,
    cb: (event: MistyTemplateEventMap[K]) => void,
  ): () => void;
  on(type: string, cb: (event: MistyTemplateEvent) => void): () => void;

  log(level: string, ...args: unknown[]): void;
}

declare const Misty: MistyApi;
