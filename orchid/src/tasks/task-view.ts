// How a task presents wherever it is listed: the fields a listing reads off it,
// and the command that takes it. Shared by the CLI's lists and the dashboard.

import type { TaskStatus } from "./task-fold.js";
import { isReservedTaskType } from "./task.js";

// The fields the output reads off a task: a `TaskState`, narrowed to what a line
// of terminal output needs, and so also what survives the trip over HTTP.
export interface TaskView {
  taskId: string;
  taskType: string;
  status: TaskStatus;
  input: Record<string, unknown>;
}

// A reserved type is work for a human — an `orchid.ask` is answered, not claimed
// and worked — so the hint names the command that can take it.
export function commandHint(task: TaskView): string {
  const command = isReservedTaskType(task.taskType) ? "answer" : "claim";
  return `orchid ${command} ${task.taskId}`;
}
