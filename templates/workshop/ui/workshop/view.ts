import { openClaude, type Task } from "../../events/projection.ts";

export type Tone = "planned" | "active" | "done" | "failed";

export function tone(task: Task): Tone {
  switch (task.status) {
    case "new":
      return "planned";
    case "implementing":
    case "previewing":
    case "rebasing":
    case "committing":
    case "merging":
      return "active";
    case "resolving":
      return openClaude(task.rebase?.resolver) ? "active" : "failed";
    case "implemented":
      return task.finished ? "done" : "failed";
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
      return task.finished ? "implemented" : `exited ${task.exit?.exitCode ?? ""}`.trim();
    case "previewing":
      return task.preview?.runId ? "previewing" : "starting";
    case "rebasing":
      return "rebasing";
    case "resolving":
      return "conflict";
    case "committing":
      return "committing";
    case "merging":
      return "merging";
    case "merged":
      return "merged";
  }
}

export const vscodeUrl = (path: string) =>
  `vscode://file${path.split("/").map(encodeURIComponent).join("/")}`;

export function deleteWarning(task: Task): string {
  if (!task.branch) return "Delete this task?";
  const stopped =
    openClaude(task) || openClaude(task.rebase?.resolver) || openClaude(task.commit)
      ? "Claude is stopped."
      : task.status === "previewing"
        ? "The preview is stopped."
        : task.status === "rebasing"
          ? "The rebase is stopped."
          : undefined;
  const what =
    task.status === "merged"
      ? `Delete the task, its worktree and ${task.branch}?`
      : `Delete the task, its worktree and ${task.branch}, unmerged work included?`;
  return [what, stopped].filter(Boolean).join(" ");
}
