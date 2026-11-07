import {
  currentStage,
  latestSession,
  openClaude,
  sessionStatus,
  type Issue,
  type Session,
  type Stage,
} from "../../events/projection.ts";
import type { SessionKind, StageName } from "../../events/schema.ts";

export type Tone = "planned" | "active" | "done" | "merged" | "failed";

export function tone(issue: Issue): Tone {
  if (issue.status === "new") return "planned";
  if (issue.status === "merged") return "merged";
  if (issue.merge?.running) return "active";
  const latest = latestSession(issue);
  if (!latest) return "done";
  switch (sessionStatus(latest)) {
    case "running":
      return "active";
    case "failed":
      return "failed";
    case "done":
      return "done";
  }
}

export const KINDS: Record<SessionKind, string> = {
  implement: "Implement",
  empty: "Session",
  rebase: "Rebase",
};

export const STAGE_LABELS: Record<StageName, string> = {
  agent: "Agent",
  lint: "Lint",
  test: "Test",
  commit: "Commit",
};

const RUNNING: Record<StageName, string> = {
  agent: "implementing",
  lint: "linting",
  test: "testing",
  commit: "committing",
};

export function statusLabel(issue: Issue): string {
  if (issue.status === "new") return "new";
  if (issue.status === "merged") return "merged";
  if (issue.merge?.running) return "merging";
  const latest = latestSession(issue);
  if (!latest) return "implemented";
  const stage = currentStage(latest);
  switch (sessionStatus(latest)) {
    case "running":
      return stage?.status === "running"
        ? latest.kind === "rebase" && stage.name === "agent"
          ? "rebasing"
          : RUNNING[stage.name]
        : "starting";
    case "failed":
      return `${stage?.name ?? "session"} failed`;
    case "done":
      return latest.kind === "rebase" ? "rebased" : "implemented";
  }
}

export const sessionLabel = (session: Session) => `${session.sessionNum} ${KINDS[session.kind]}`;

export const vscodeUrl = (path: string) =>
  `vscode://file${path.split("/").map(encodeURIComponent).join("/")}`;

export function deleteWarning(issue: Issue): string {
  if (!issue.branch) return "Delete this issue?";
  const stages = Object.values(issue.sessions).flatMap((session) => session.stages);
  const claude = stages.some((stage) => stage.sessionId && openClaude(stage));
  const stopped = claude
    ? "Claude is stopped."
    : stages.some((stage) => stage.status === "running")
      ? "The running stage is stopped."
      : issue.merge?.running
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

export const exitMessage = (stage: Stage) =>
  stage.exit?.finished
    ? "Claude finished."
    : `Claude exited: ${stage.exit?.reason ?? stage.exit?.exitCode}.`;
