import { openClaude, type Task } from "../../events/projection.ts";

export type Tone = "planned" | "active" | "done" | "merged" | "failed";

export function tone(task: Task): Tone {
  switch (task.status) {
    case "new":
      return "planned";
    case "implementing":
    case "rebasing":
    case "committing":
    case "merging":
      return "active";
    case "resolving":
      return openClaude(task.rebase?.resolver) ? "active" : "failed";
    case "implemented":
      return task.finished ? "done" : "failed";
    case "merged":
      return "merged";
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
    openClaude(task) || openClaude(task.rebase?.resolver)
      ? "Claude is stopped."
      : task.status === "rebasing"
        ? "The rebase is stopped."
        : task.status === "committing"
          ? "The commit is stopped."
          : task.status === "merging"
            ? "The merge is stopped."
            : undefined;
  const what =
    task.status === "merged"
      ? `Delete the task, its worktree and ${task.branch}?`
      : `Delete the task, its worktree and ${task.branch}, unmerged work included?`;
  const preview = task.preview?.running ? "The preview is stopped." : undefined;
  return [what, stopped, preview].filter(Boolean).join(" ");
}

export const moreCommits = (count: number) => `+${count} more commit${count === 1 ? "" : "s"}`;
