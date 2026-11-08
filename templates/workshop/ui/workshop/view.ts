import {
  currentStage,
  latestSession,
  nextStage,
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
    case "waiting":
      return "planned";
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
  setup: "Setup",
  agent: "Agent",
  lint: "Lint",
  test: "Test",
  commit: "Commit",
};

const RUNNING: Record<StageName, string> = {
  setup: "setting up",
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
      return latest.kind === "rebase" && stage.name === "agent" ? "rebasing" : RUNNING[stage.name];
    case "failed":
      return `${stage.name} failed`;
    case "waiting":
      return `waiting for ${nextStage(latest)}`;
    case "done":
      return latest.kind === "rebase" ? "rebased" : "implemented";
  }
}

export const sessionLabel = (session: Session) => `${session.sessionNum} ${KINDS[session.kind]}`;

export const vscodeUrl = (path: string) =>
  `vscode://file${path.split("/").map(encodeURIComponent).join("/")}`;

export const moreCommits = (count: number) => `+${count} more commit${count === 1 ? "" : "s"}`;

export const exitMessage = (stage: Stage) =>
  stage.exit?.finished
    ? "Claude finished."
    : `Claude exited: ${stage.exit?.reason ?? stage.exit?.exitCode}.`;
