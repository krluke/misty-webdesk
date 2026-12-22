interface MistyWindow {
  id: number;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  output?: string;
  active?: boolean;
  hidden?: boolean;
  minimized?: boolean;
  alwaysOnTop?: boolean;
  workspace?: number | null;
  floating?: { x: number; y: number; w: number; h: number } | null;
}

interface MistyOutput {
  name: string;
  active?: boolean;
  w?: number;
  h?: number;
  scale?: number;
  usableX?: number;
  usableY?: number;
  usableW?: number;
  usableH?: number;
}

interface MistyPlacement {
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
  output?: string;
}

interface MistyLayoutApi {
  columns(windows: MistyWindow[], output: MistyOutput | undefined, opts?: unknown): MistyPlacement[];
  grid(windows: MistyWindow[], output: MistyOutput | undefined, opts?: unknown): MistyPlacement[];
  masterStack(windows: MistyWindow[], output: MistyOutput | undefined, opts?: unknown): MistyPlacement[];
}

interface MistyTemplateEvent {
  type?: string;
  name?: string;
  payload?: unknown;
}

interface MistyApi {
  layout: MistyLayoutApi;
  loadState(): unknown;
  saveState(state: unknown): boolean;
  publishTemplateState(state: unknown): unknown;
  relayout(): unknown;
  setInputPolicy(policy: unknown): unknown;
  setWindowRules(rules: unknown[]): unknown;
  on(type: string, cb: (event: MistyTemplateEvent) => void): () => void;
  log(level: string, ...args: unknown[]): void;
}

declare const Misty: MistyApi;
