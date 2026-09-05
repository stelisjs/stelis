// The read model a hosted terminal's run reports, shared by every host that
// spawns one: a cron script, a workflow step. Not a log entry; folded state a
// process keeps in memory, so `GET /api/runs` reads it here rather than off
// the log.

export type SessionStatus = "running" | "exited";

export interface SessionHealth {
  taskId: string;
  taskType: string;
  status: SessionStatus;
  // The exit code, once the run has exited.
  exitCode?: number;
  // How long the run has been up, while `running`.
  uptimeMs?: number;
  // This run holds a `reopen` command of its own, kept with the run rather
  // than declared per task type.
  reopenable?: boolean;
}

// Why `reopen` did not start a terminal. Each maps to one HTTP answer.
export type ReopenRefusal =
  | "unknown-task"
  | "not-declared"
  | "not-finished"
  | "already-open"
  | "unavailable";
