interface MistyWindow {
  id: number;
  output?: string;
  hidden?: boolean;
}

interface MistyOutput {
  name: string;
  active?: boolean;
  w?: number;
  h?: number;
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
  on(type: string, cb: (event: MistyTemplateEvent) => void): () => void;
  log(level: string, ...args: unknown[]): void;
}

declare const Misty: MistyApi;
