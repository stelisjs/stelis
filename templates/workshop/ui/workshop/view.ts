import { openClaude, type Issue } from "../../events/projection.ts";

export type Tone = "planned" | "active" | "done" | "merged" | "failed";

export function tone(issue: Issue): Tone {
  switch (issue.status) {
    case "new":
      return "planned";
    case "implementing":
    case "rebasing":
    case "committing":
    case "merging":
      return "active";
    case "resolving":
      return openClaude(issue.rebase?.resolver) ? "active" : "failed";
    case "implemented":
      return issue.finished ? "done" : "failed";
    case "merged":
      return "merged";
  }
}

export function statusLabel(issue: Issue): string {
  switch (issue.status) {
    case "new":
      return "new";
    case "implementing":
      return issue.runId ? "implementing" : "starting";
    case "implemented":
      return issue.finished ? "implemented" : `exited ${issue.exit?.exitCode ?? ""}`.trim();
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

export function deleteWarning(issue: Issue): string {
  if (!issue.branch) return "Delete this issue?";
  const stopped =
    openClaude(issue) || openClaude(issue.rebase?.resolver)
      ? "Claude is stopped."
      : issue.status === "rebasing"
        ? "The rebase is stopped."
        : issue.status === "committing"
          ? "The commit is stopped."
          : issue.status === "merging"
            ? "The merge is stopped."
            : undefined;
  const what =
    issue.status === "merged"
      ? `Delete the issue, its worktree and ${issue.branch}?`
      : `Delete the issue, its worktree and ${issue.branch}, unmerged work included?`;
  const preview = issue.preview?.running ? "The preview is stopped." : undefined;
  return [what, stopped, preview].filter(Boolean).join(" ");
}

export const moreCommits = (count: number) => `+${count} more commit${count === 1 ? "" : "s"}`;
