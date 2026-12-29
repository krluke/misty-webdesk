export interface WebdeskBootstrap {
  readonly version: number;
  readonly surface: SurfaceInfo | null;
  readonly ready: Promise<InitialSnapshot>;
  invoke<T = unknown>(method: string, params?: unknown): Promise<T>;
  on(event: string, cb: (payload: unknown) => void): () => void;
}

export interface SurfaceInfo {
  id: string;
  output: string | null;
  layer: "background" | "bottom" | "top" | "overlay";
  width: number;
  height: number;
  scale: number;
  visible: boolean;
}

export interface StatsSnapshot {
  cpu?: unknown;
  memory?: unknown;
  battery?: unknown;
  network?: unknown;
}

export interface Webdesk extends WebdeskBootstrap {
  currentSurface(): SurfaceInfo | null;
  snapshot(): InitialSnapshot | null;
  onState(cb: (snapshot: InitialSnapshot) => void): () => void;
  onStats(cb: (stats: StatsSnapshot) => void): () => void;
  onProviders(cb: (providers: Record<string, ProviderEntry>) => void): () => void;
  onVisibility(cb: (event: { visible: boolean }) => void): () => void;
  windows: {
    focus(id: number): Promise<unknown>;
    close(id?: number): Promise<unknown>;
    moveToWorkspace(id: number, workspace: number): Promise<unknown>;
    setFlags(id: number, flags: WindowFlagsPatch): Promise<unknown>;
    move(id: number, x: number, y: number): Promise<unknown>;
    resize(id: number, w: number, h: number): Promise<unknown>;
  };
  workspace: { activate(index: number): Promise<unknown> };
  template: {
    command(name: string, payload?: unknown): Promise<unknown>;
    state(): Promise<unknown>;
  };
  apps: { list(): Promise<unknown>; launch(id: string): Promise<unknown> };
  stats: {
    subscribe(keys?: string[]): Promise<unknown>;
    unsubscribe(): Promise<unknown>;
    snapshot(): StatsSnapshot;
  };
  surface: {
    show(id: string): Promise<unknown>;
    hide(id: string): Promise<unknown>;
    list(): Promise<unknown>;
  };
  theme: { set(patch: object): Promise<unknown>; setFor(output: string, patch: object): Promise<unknown> };
  providers: {
    list(): Promise<ProviderEntry[]>;
    get(id: string): Promise<ProviderEntry>;
    snapshot(): Record<string, ProviderEntry>;
  };
  host: { info(): Promise<unknown>; diagnostics(): Promise<HostDiagnostics> };
}

export interface WindowRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface WindowFlagsPatch {
  floating?: WindowRect | null;
  minimized?: boolean;
  alwaysOnTop?: boolean;
  workspace?: number | null;
}

export interface HostDiagnostics {
  uptimeSeconds: number;
  views: number;
  surfaces: Array<{ id: string; output: string; initialized: boolean; hidden?: boolean }>;
  webProcessTerminations: Record<string, number>;
  totalWebProcessTerminations: number;
  lastWebProcessTermination: { surface: string; reason: string } | null;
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

export interface InitialSnapshot {
  protocolVersion: number;
  compositor: { api: string; apiVersion: string; compositor: string };
  activeTemplate: { name: string | null; dir: string | null };
  windows: unknown[];
  outputs: unknown[];
  workspaces: { indices: number[]; active: number; used: number[] };
  theme: unknown;
  motion: {
    reducedMotion: boolean;
    animationsEnabled: boolean;
    durationMs: number | null;
    easing: string | null;
  };
  template: { template: string | null; revision: number; state: unknown };
  apps: unknown[];
  stats: StatsSnapshot;
  providers?: Record<string, ProviderEntry>;
  host: { version: string; surfaceId: string; bridge: string; engine: string };
}

export function createWebdesk(bootstrap?: WebdeskBootstrap | null): Webdesk;
export function createMockWebdesk(options?: { surface?: string }): Webdesk;
