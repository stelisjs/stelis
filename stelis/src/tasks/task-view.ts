// How a task presents wherever it is listed: the fields a listing reads off it,
// and the command that takes it. Shared by the CLI's lists and the dashboard.

import { ASK_TASK_TYPE } from "../stelisTasks.js";
import type { TaskStatus } from "./task-fold.js";

// The fields the output reads off a task: a `TaskState`, narrowed to what a line
// of terminal output needs, and so also what survives the trip over HTTP.
export interface TaskView {
  taskId: string;
  taskType: string;
  status: TaskStatus;
  input: Record<string, unknown>;
}

// An ask is answered rather than claimed and worked. Every other type is
// claimed, including the reserved ones nobody answers.
export function commandHint(task: TaskView): string {
  const command = task.taskType === ASK_TASK_TYPE ? "answer" : "claim";
  return `stelis ${command} ${task.taskId}`;
}
