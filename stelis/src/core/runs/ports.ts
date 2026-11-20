export interface ProcessSpec {
  label: string;
  command: string;
  /** As written in the config: relative to the project root. */
  cwd?: string;
  vars: Record<string, string | undefined>;
  /** Receives what the process itself writes, without the host's own notes such as its exit code. */
  output?(chunk: string): void;
}

export interface ProcessHost {
  spawn(spec: ProcessSpec): ProcessHandle;
}

export interface ProcessHandle {
  readonly exited: Promise<number>;
  respawn(spec: ProcessSpec): Promise<number>;
  output(listener: (chunk: string) => void): () => void;
  scrollback(): readonly string[];
  input(data: string): void;
  resize(cols: number, rows: number): void;
  kill(signal: string): void;
}

export interface RunLogSink {
  append(runId: string, chunks: readonly string[]): Promise<void>;
}

export interface RunLogEntry {
  id: string;
  runId: string;
  chunk: string;
  recordedAt: Date;
}

export interface RunLogQuery {
  before?: string;
  after?: string;
  runIds?: readonly string[];
}

export interface RunLogPage {
  entries: RunLogEntry[];
  hasMore: boolean;
}

export interface RunLogReads {
  entries?(query?: RunLogQuery): Promise<RunLogPage>;
  read(runId: string): Promise<readonly string[]>;
}

export interface Signals {
  publish(channel: string, message: unknown): Promise<void>;
  subscribe(channel: string, listener: (message: unknown) => void): () => void;
}
