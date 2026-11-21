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
