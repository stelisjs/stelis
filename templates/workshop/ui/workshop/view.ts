import type { Issue } from "../../projections/issuesProjection.ts";
import {
  AGENT,
  agentOf,
  awaitedApproval,
  currentPhase,
  labelOf,
  nextPhase,
  pendingStage,
  progress,
  type Phase,
} from "../../projections/issuesSelectors.ts";

export type Tone = "planned" | "active" | "done" | "merged" | "failed";

export function tone(issue: Issue): Tone {
  if (issue.status === "new") {
    return "planned";
  }
  if (issue.status === "merged") {
    return "merged";
  }
  if (issue.merge?.running) {
    return "active";
  }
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

const WAITING_FOR_APPROVAL = "waiting for your review";

const named = (name: string) => labelOf(name).toLowerCase();

function waiting(issue: Issue, phase: Phase): string {
  if (awaitedApproval(issue) !== undefined) {
    return WAITING_FOR_APPROVAL;
  }
  const stage = phase === AGENT ? pendingStage(issue) : phase;
  return stage === undefined ? "waiting for a session" : `waiting for ${named(stage)}`;
}

export function statusLabel(issue: Issue): string {
  if (issue.status === "new") {
    return "new";
  }
  if (issue.status === "merged") {
    return "merged";
  }
  if (issue.merge?.running) {
    return "merging";
  }
  const { phase } = currentPhase(issue);
  const stage = phase === AGENT ? (agentOf(issue)?.step ?? phase) : phase;
  switch (progress(issue)) {
    case "running":
      return `running ${named(stage)}`;
    case "failed":
      return `${named(stage)} failed`;
    case "waiting":
      return waiting(issue, nextPhase(issue) ?? phase);
    case "done":
      return awaitedApproval(issue) === undefined ? "done" : WAITING_FOR_APPROVAL;
  }
}

export const vscodeUrl = (path: string) =>
  `vscode://file${path.split("/").map(encodeURIComponent).join("/")}`;

export const moreCommits = (count: number) => `+${count} more commit${count === 1 ? "" : "s"}`;
