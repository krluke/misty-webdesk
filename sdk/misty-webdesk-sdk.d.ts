/**
 * Misty WebDesk SDK type declarations.
 *
 * These types describe the public SDK surface shared by the real
 * `webdesk-host` bootstrap and the browser mock (`createMockWebdesk`).
 * Fields marked optional are additive / capability-dependent.
 */

export interface WebdeskBootstrap {
  readonly version: number;
  readonly surface: SurfaceInfo | null;
  readonly ready: Promise<InitialSnapshot>;
  invoke<T = unknown>(method: string, params?: unknown): Promise<T>;
  on(event: string, cb: (payload: unknown) => void): () => void;
}

export type SurfaceLayer = "background" | "bottom" | "top" | "overlay";

export interface SurfaceInfo {
  id: string;
  output: string | null;
  layer: SurfaceLayer;
  width: number;
  height: number;
  scale: number;
  visible: boolean;
  transparent?: boolean;
  input?: "auto" | "none";
}

export interface SurfaceVisibilityEvent {
  visible: boolean;
}

export interface WindowRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface MistyWindow {
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
  active: boolean;
  title: string;
  appId: string;
  pid?: number;
  cmd?: string;
  x11?: boolean;
  maximized?: boolean;
  fullscreen?: boolean;
  hidden?: boolean;
  hiddenBy?: "js" | "wm";
  output?: string;
  hovered?: boolean;
  minimized?: boolean;
  alwaysOnTop?: boolean;
  workspace?: number | null;
  floating?: WindowRect | null;
  [key: string]: unknown;
}

export interface MistyOutput {
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
  active: boolean;
  scale: number;
  usableX: number;
  usableY: number;
  usableW: number;
  usableH: number;
  sceneId?: number | null;
  [key: string]: unknown;
}

export interface WorkspaceState {
  indices: number[];
  active: number;
  used: number[];
}

export interface ThemePatch {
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
  [key: string]: unknown;
}

export interface ThemeState {
  global?: ThemePatch;
  perOutput?: Record<string, ThemePatch>;
  effective?: Record<string, ThemePatch>;
  [key: string]: unknown;
}

export interface MotionTokens {
  reducedMotion: boolean;
  animationsEnabled: boolean;
  durationMs: number | null;
  easing: string | null;
}

export type LayoutMode = "columns" | "grid" | "master";
export type VisualQuality = "full" | "balanced" | "minimal";

export interface WebdeskLayoutPolicy {
  mode: LayoutMode;
  gap: number;
}

export interface WebdeskInputPolicy {
  clickToFocus?: boolean;
  raiseOnClick?: boolean;
  blurOnBackgroundClick?: boolean;
  focusNewWindows?: boolean;
  dragButton?: "left" | "middle" | "right" | number;
  dragMods?: string[];
  resizeButton?: "left" | "middle" | "right" | number;
  resizeMods?: string[];
  [key: string]: unknown;
}

export interface WebdeskWindowRule {
  appId?: string;
  title?: string;
  cmd?: string;
  floating?: boolean | WindowRect;
  workspace?: number;
  alwaysOnTop?: boolean;
  minimized?: boolean;
  output?: string;
  fullscreen?: boolean;
  consumeCloseKeys?: boolean;
  [key: string]: unknown;
}

/** Reference WebDesk template state. Custom templates may add fields. */
export interface WebdeskTemplateState {
  layout?: WebdeskLayoutPolicy;
  workspace?: number;
  workspaceLayouts?: Record<string, WebdeskLayoutPolicy>;
  modes?: LayoutMode[];
  inputPolicy?: WebdeskInputPolicy;
  windowRules?: WebdeskWindowRule[];
  quality?: VisualQuality;
  [key: string]: unknown;
}

export interface TemplateStateEnvelope<TState = WebdeskTemplateState | null> {
  template: string | null;
  revision: number;
  state: TState;
  /** Host wall clock (ms) when the envelope was delivered/observed. */
  hostTimeMs?: number;
}

export interface AppInfo {
  id: string;
  name: string;
  exec?: string;
  icon?: string;
  categories?: string[];
  [key: string]: unknown;
}

export interface CpuStats {
  usage?: number;
  [key: string]: unknown;
}

export interface MemoryStats {
  totalKb?: number;
  availKb?: number;
  [key: string]: unknown;
}

export interface StatsSnapshot {
  cpu?: CpuStats;
  memory?: MemoryStats;
  battery?: Record<string, unknown>;
  network?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface ProviderEntry {
  id: string;
  kind: "file" | "command";
  format: "json" | "text";
  intervalMs: number;
  status: "pending" | "ok" | "error";
  value: unknown;
  error: string | null;
  updatedAtMs: number | null;
}

export interface HostSurfaceDiagnostic {
  id: string;
  output: string;
  initialized: boolean;
  hidden?: boolean;
}

export interface HostDiagnostics {
  uptimeSeconds: number;
  views: number;
  nativeViews?: number;
  surfaces: HostSurfaceDiagnostic[];
  webProcessTerminations: Record<string, number>;
  totalWebProcessTerminations: number;
  lastWebProcessTermination: { surface: string; reason: string } | null;
}

export interface HostInfo {
  version: string;
  surfaceId: string;
  bridge: "connected" | "reconnecting" | "disconnected";
  engine: "webkitgtk" | "wpe" | "mock";
  error?: string | null;
  diagnostics?: HostDiagnostics;
}

export interface InitialSnapshot {
  protocolVersion: number;
  compositor: { api: string; apiVersion: string; compositor: string };
  activeTemplate: { name: string | null; dir: string | null };
  windows: MistyWindow[];
  outputs: MistyOutput[];
  workspaces: WorkspaceState;
  theme: ThemeState;
  motion: MotionTokens;
  template: TemplateStateEnvelope;
  apps: AppInfo[];
  stats: StatsSnapshot;
  /** Omitted unless the surface has the `providers` capability. */
  providers?: Record<string, ProviderEntry>;
  host: HostInfo;
}

export interface OkResult {
  ok: true;
  [key: string]: unknown;
}

export interface TemplateCommandResult {
  accepted?: true;
  ok?: true;
  [key: string]: unknown;
}

export interface TemplateCommandError {
  code: string;
  message: string;
}

export interface WindowFlagsPatch {
  floating?: WindowRect | null;
  minimized?: boolean;
  alwaysOnTop?: boolean;
  workspace?: number | null;
}

export interface WindowsOpenedEvent {
  id: number;
  title?: string | null;
  appId?: string | null;
  pid?: number | null;
  cmd?: string | null;
}

export interface WindowsClosedEvent {
  id: number;
}

export interface WindowsUpdatedEvent {
  id: number;
  title?: string | null;
  appId?: string | null;
  maximized?: boolean;
  fullscreen?: boolean;
}

export interface WindowsFocusedEvent {
  id: number;
}

export interface WindowsTransitionDoneEvent {
  id: number;
  kind: "open" | "move" | "zoom";
}

export interface TemplateStateEvent {
  template: string | null;
  revision: number;
  state: WebdeskTemplateState | null;
  hostTimeMs?: number;
}

export interface ThemeChangedEvent {
  scope: string;
  theme: ThemeState;
}

export interface HostBridgeEvent {
  status: string;
}

export interface WebdeskEventMap {
  "state.reset": InitialSnapshot;
  "stats.reset": StatsSnapshot;
  "providers.reset": Record<string, ProviderEntry>;
  "surface.visibility": SurfaceVisibilityEvent;
  "windows.opened": WindowsOpenedEvent;
  "windows.closed": WindowsClosedEvent;
  "windows.updated": WindowsUpdatedEvent;
  "windows.focused": WindowsFocusedEvent;
  "windows.transitionDone": WindowsTransitionDoneEvent;
  "template.state": TemplateStateEvent;
  "template.reloaded": { template: string | null };
  "theme.changed": ThemeChangedEvent;
  "host.bridge": HostBridgeEvent;
  "state.changed": { appliedSeq: number; domains: string[]; workspace?: number };
  [event: string]: unknown;
}

export interface Webdesk extends WebdeskBootstrap {
  currentSurface(): SurfaceInfo | null;
  snapshot(): InitialSnapshot | null;

  /** Full state snapshot (`state.reset`). Does not fire for stats/providers. */
  onState(cb: (snapshot: InitialSnapshot) => void): () => void;
  /** Lightweight template-state updates (no full snapshot refetch). */
  onTemplateState(cb: (event: TemplateStateEvent) => void): () => void;
  /** Lightweight CPU/memory/battery/network updates (`stats.reset`). */
  onStats(cb: (stats: StatsSnapshot) => void): () => void;
  /** Provider updates (`providers.reset`; only surfaces with `providers`). */
  onProviders(cb: (providers: Record<string, ProviderEntry>) => void): () => void;
  /** Surface visibility changes (`surface.visibility`, including hidden cache). */
  onVisibility(cb: (event: SurfaceVisibilityEvent) => void): () => void;
  /** Typed event subscription for known host events. */
  on<K extends keyof WebdeskEventMap>(
    event: K,
    cb: (payload: WebdeskEventMap[K]) => void,
  ): () => void;
  /** Raw event subscription for any host event. */
  on(event: string, cb: (payload: unknown) => void): () => void;

  windows: {
    focus(id: number): Promise<OkResult>;
    close(id?: number): Promise<OkResult>;
    moveToWorkspace(id: number, workspace: number): Promise<OkResult>;
    setFlags(id: number, flags: WindowFlagsPatch): Promise<OkResult>;
    move(id: number, x: number, y: number): Promise<OkResult>;
    resize(id: number, w: number, h: number): Promise<OkResult>;
  };
  workspace: {
    activate(index: number): Promise<OkResult>;
  };
  template: {
    command(name: string, payload?: unknown): Promise<TemplateCommandResult>;
    state(): Promise<TemplateStateEnvelope>;
  };
  apps: {
    list(): Promise<AppInfo[]>;
    launch(id: string): Promise<OkResult>;
  };
  stats: {
    subscribe(keys?: Array<"cpu" | "memory" | "battery" | "network"> | string[]): Promise<OkResult>;
    unsubscribe(): Promise<OkResult>;
    get(): Promise<StatsSnapshot>;
    snapshot(): StatsSnapshot;
  };
  surface: {
    show(id: string): Promise<OkResult>;
    hide(id: string): Promise<OkResult>;
    setKeyboard(
      id: string,
      keyboard: "none" | "on_demand" | "exclusive",
    ): Promise<OkResult>;
    setInput(id: string, input: "auto" | "none"): Promise<OkResult>;
    list(): Promise<SurfaceInfo[]>;
  };
  theme: {
    set(patch: ThemePatch): Promise<OkResult>;
    setFor(output: string, patch: ThemePatch): Promise<OkResult>;
  };
  providers: {
    list(): Promise<ProviderEntry[]>;
    get(id: string): Promise<ProviderEntry>;
    snapshot(): Record<string, ProviderEntry>;
  };
  host: {
    info(): Promise<HostInfo>;
    diagnostics(): Promise<HostDiagnostics>;
  };
}

/**
 * Create the SDK bound to the injected host bootstrap, or fall back to the
 * browser mock when no bootstrap is present.
 *
 * @example
 * const w = createWebdesk();
 * const snapshot = await w.ready;
 * const off = w.onState((next) => render(next));
 */
export function createWebdesk(bootstrap?: WebdeskBootstrap | null): Webdesk;

/**
 * Create the in-memory browser mock provider.
 *
 * @param options.surface initial surface id (`"panel"`, `"overlay"`, ...)
 */
export function createMockWebdesk(options?: { surface?: string }): Webdesk;
