import {
  currentPhase,
  nextPhase,
  progress,
  agentOf,
  type Issue,
  type Phase,
  type Run,
} from "../../events/projection.ts";

export type Tone = "planned" | "active" | "done" | "merged" | "failed";

export function tone(issue: Issue): Tone {
  if (issue.status === "new") return "planned";
  if (issue.status === "merged") return "merged";
  if (issue.merge?.running) return "active";
  switch (progress(issue)) {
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

const PHASE_LABELS: Record<Phase, string> = {
  setup: "Setup",
  agent: "Session",
  format: "Format",
  lint: "Lint",
  test: "Tests",
  commit: "Commit",
};

const RUNNING: Record<Phase, string> = {
  setup: "setting up",
  agent: "implementing",
  format: "formatting",
  lint: "linting",
  test: "testing",
  commit: "committing",
};

const WAITING: Record<Phase, string> = {
  setup: "waiting for setup",
  agent: "waiting for a session",
  format: "waiting for format",
  lint: "waiting for lint",
  test: "waiting for tests",
  commit: "in review",
};

export function statusLabel(issue: Issue): string {
  if (issue.status === "new") return "new";
  if (issue.status === "merged") return "merged";
  if (issue.merge?.running) return "merging";
  const { phase } = currentPhase(issue);
  const rebasing = phase === "agent" && agentOf(issue)?.step === "rebase";
  switch (progress(issue)) {
    case "running":
      return rebasing ? "rebasing" : RUNNING[phase];
    case "failed":
      return rebasing ? "rebase failed" : `${PHASE_LABELS[phase].toLowerCase()} failed`;
    case "waiting":
      return WAITING[nextPhase(issue)!];
    case "done":
      return "committed";
  }
}

export const vscodeUrl = (path: string) =>
  `vscode://file${path.split("/").map(encodeURIComponent).join("/")}`;

export const moreCommits = (count: number) => `+${count} more commit${count === 1 ? "" : "s"}`;

export const exitMessage = (run: Run) =>
  run.exit?.finished
    ? "Claude finished."
    : `Claude exited: ${run.exit?.reason ?? run.exit?.exitCode}.`;
