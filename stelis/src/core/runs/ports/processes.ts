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
