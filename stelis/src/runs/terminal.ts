// The read model a hosted terminal's run reports, shared by every host that
// spawns one: a workflow step, a bot session. Not a log entry; folded state a
// process keeps in memory, so `GET /api/terminals` reads it here rather than off
// the log.

export type SessionStatus = "running" | "exited";

export interface SessionHealth {
  runId: string;
  runType: string;
  status: SessionStatus;
  // The exit code, once the run has exited.
  exitCode?: number;
  // How long the run has been up, while `running`.
  uptimeMs?: number;
  // This run has a `reopen` command of its own.
  reopenable?: boolean;
}

// Why `reopen` did not start a terminal. Each maps to one HTTP answer.
export type ReopenRefusal =
  "unknown-run" | "not-declared" | "not-finished" | "already-open" | "unavailable";
