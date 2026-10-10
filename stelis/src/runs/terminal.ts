export type SessionStatus = "running" | "exited";

export interface SessionHealth {
  runId: string;
  runType: string;
  status: SessionStatus;
  exitCode?: number;
  uptimeMs?: number;
  reopenable?: boolean;
}

export type ReopenRefusal =
  "unknown-run" | "not-declared" | "not-finished" | "already-open" | "unavailable";
