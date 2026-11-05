import type { Task } from "../../events/projection.ts";

export type Tone = "planned" | "active" | "done" | "failed";

export function tone(task: Task): Tone {
  switch (task.status) {
    case "new":
      return "planned";
    case "implementing":
    case "committing":
    case "merging":
      return "active";
    case "implemented":
      return task.exitCode === 0 ? "done" : "failed";
    case "merged":
      return "done";
  }
}

export function statusLabel(task: Task): string {
  switch (task.status) {
    case "new":
      return "new";
    case "implementing":
      return task.runId ? "implementing" : "starting";
    case "implemented":
      return task.exitCode === 0 ? "implemented" : `exited ${task.exitCode ?? ""}`.trim();
    case "committing":
      return "committing";
    case "merging":
      return "merging";
    case "merged":
      return "merged";
  }
}

export function deleteWarning(task: Task): string {
  if (!task.branch) return "Delete this task?";
  if (task.status === "merged") return `Delete the task, its worktree and ${task.branch}?`;
  return `Delete the task, its worktree and ${task.branch}, unmerged work included?`;
}
