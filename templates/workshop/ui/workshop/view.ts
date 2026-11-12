import {
  currentPhase,
  nextPhase,
  pendingStage,
  progress,
  agentOf,
  stagesOf,
  type Issue,
  type Phase,
} from "../../events/projection.ts";
import type { StageKind, StepName } from "../../events/schema.ts";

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

export const STAGE_LABELS: Record<StageKind | "approval", string> = {
  plan: "Plan",
  approval: "Approve",
  implement: "Implement",
  review: "Review",
};

const STAGE_RUNNING: Partial<Record<StepName, string>> = {
  plan: "planning",
  review: "reviewing",
};

const STAGE_WAITING: Record<StageKind | "approval", string> = {
  plan: "waiting for a plan",
  approval: "waiting for your review",
  implement: "waiting for a session",
  review: "waiting for a review",
};

function waiting(issue: Issue, phase: Phase): string {
  const stage = phase === "agent" ? pendingStage(issue) : undefined;
  const kind = stage === undefined ? undefined : stagesOf(issue)[stage]?.kind;
  return kind ? STAGE_WAITING[kind] : WAITING[phase];
}

export function statusLabel(issue: Issue): string {
  if (issue.status === "new") return "new";
  if (issue.status === "merged") return "merged";
  if (issue.merge?.running) return "merging";
  const { phase } = currentPhase(issue);
  const agent = phase === "agent" ? agentOf(issue) : undefined;
  const stage = agent?.stage === undefined ? undefined : stagesOf(issue)[agent.stage];
  switch (progress(issue)) {
    case "running":
      return (agent && STAGE_RUNNING[agent.step]) ?? RUNNING[phase];
    case "failed":
      return `${(stage ? STAGE_LABELS[stage.kind] : PHASE_LABELS[phase]).toLowerCase()} failed`;
    case "waiting":
      return waiting(issue, nextPhase(issue)!);
    case "done":
      return "committed";
  }
}

export const vscodeUrl = (path: string) =>
  `vscode://file${path.split("/").map(encodeURIComponent).join("/")}`;

export const moreCommits = (count: number) => `+${count} more commit${count === 1 ? "" : "s"}`;
