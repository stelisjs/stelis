import type { StageName } from "../events/schema.ts";
import type { Issue, Step } from "./issues.ts";

export type IssueStatus =
  | "new"
  | "running"
  | "waiting"
  | "failed"
  | "stopped"
  | "merged";

export const labelOf = (stage: StageName): string =>
  stage.replace(
    /([a-z])([A-Z])/g,
    (_, end: string, start: string) => `${end} ${start.toLowerCase()}`,
  );

export const currentStep = (issue: Issue): Step | undefined =>
  issue.steps.at(-1);

export const latestStep = (issue: Issue, stage: StageName): Step | undefined =>
  issue.steps.findLast((step) => step.stage === stage);

export function nextStage(
  issue: Issue,
  stage: StageName,
): StageName | undefined {
  const at = issue.stages.indexOf(stage);
  return at === -1 ? undefined : issue.stages[at + 1];
}

export function statusOf(issue: Issue): IssueStatus {
  if (issue.merged) {
    return "merged";
  }
  if (issue.stages.length === 0) {
    return "new";
  }
  const current = currentStep(issue);
  if (current?.status === "failed") {
    return "failed";
  }
  if (current?.status !== "done") {
    return "running";
  }
  if (current.stage === issue.stages.at(-1)) {
    return "waiting";
  }
  return nextStage(issue, current.stage) === undefined ? "stopped" : "running";
}

export function statusText(issue: Issue): string {
  const status = statusOf(issue);
  const current = currentStep(issue);
  switch (status) {
    case "new":
    case "merged":
      return status;
    case "waiting":
      return "waiting for your approval";
    case "failed":
      return `${current === undefined ? "Stage" : labelOf(current.stage)} failed`;
    case "stopped":
      return `${current === undefined ? "Stage" : labelOf(current.stage)} is done`;
    case "running":
      return current?.status === "running"
        ? `running ${labelOf(current.stage)}`
        : "running";
  }
}

export const GROUPS = [
  { name: "Needs you", statuses: ["waiting", "failed", "stopped"] },
  { name: "In progress", statuses: ["running"] },
  { name: "New", statuses: ["new"] },
  { name: "Done", statuses: ["merged"] },
] as const satisfies { name: string; statuses: IssueStatus[] }[];

export function awaitedApproval(issue: Issue): Step | undefined {
  return statusOf(issue) === "waiting" ? currentStep(issue) : undefined;
}

export function failedStep(issue: Issue): Step | undefined {
  return statusOf(issue) === "failed" ? currentStep(issue) : undefined;
}
