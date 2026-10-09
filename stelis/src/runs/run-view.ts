// The fields a listing reads off a run. Shared by the CLI's lists and the
// dashboard.

import type { RunStatus } from "./run-fold.js";

// A `RunState`, narrowed to what a line of terminal output needs, and so also
// what survives the trip over HTTP.
export interface RunView {
  runId: string;
  runType: string;
  status: RunStatus;
  input: Record<string, unknown>;
}
