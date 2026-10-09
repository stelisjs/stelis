// The fields a listing reads off a run. Shared by the CLI's lists and the
// dashboard.

import type { TaskStatus } from "./task-fold.js";

// A `TaskState`, narrowed to what a line of terminal output needs, and so also
// what survives the trip over HTTP.
export interface TaskView {
  taskId: string;
  taskType: string;
  status: TaskStatus;
  input: Record<string, unknown>;
}
