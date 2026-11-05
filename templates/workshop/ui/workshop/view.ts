import type { Task } from "../../events/projection.ts";

export function statusLabel(task: Task): string {
  switch (task.status) {
    case "new":
      return "new";
    case "implementing":
      return task.runId ? "implementing" : "starting";
    case "done":
      return task.exitCode === 0 ? "done" : `exited ${task.exitCode ?? ""}`.trim();
  }
}
