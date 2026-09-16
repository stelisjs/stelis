// How a task presents wherever it is listed: the fields a listing reads off it,
// and the command that takes it. Shared by the CLI's lists and the dashboard.

import type { TaskStatus } from "./task-fold.js";

// The fields the output reads off a task: a `TaskState`, narrowed to what a line
// of terminal output needs, and so also what survives the trip over HTTP.
export interface TaskView {
  taskId: string;
  taskType: string;
  status: TaskStatus;
  input: Record<string, unknown>;
}

// The command to claim a pending task.
export function commandHint(task: TaskView): string {
  return `stelis claim ${task.taskId}`;
}
