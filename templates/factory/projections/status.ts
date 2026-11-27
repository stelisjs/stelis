import type { StepLine } from "stelisjs/events";
import type { IssueStatus, StageEntry, StageName } from "../events/schema.ts";
import type { Issue, Step } from "./issues.ts";

export const labelOf = (stage: StageName): string =>
  stage.replace(
    /([a-z])([A-Z])/g,
    (_, end: string, start: string) => `${end} ${start.toLowerCase()}`,
  );

export function entryText({ stage, status }: StageEntry): string {
  const label = labelOf(stage);
  switch (status) {
    case "started":
    case "succeeded":
    case "failed":
      return `${label} ${status}`;
    case "stopped":
      return `${label} succeeded, no stage follows it`;
    case "waiting-approval":
      return `${label} succeeded, waiting for your approval`;
  }
}

export const currentStep = (issue: Issue): Step | undefined =>
  issue.steps.at(-1);

export const activeStep = (issue: Issue): Step | undefined =>
  issue.status === "merged" ? undefined : currentStep(issue);

export const latestStep = (issue: Issue, stage: StageName): Step | undefined =>
  issue.steps.findLast((step) => step.stage === stage);

export function linesOf(step: Step): StepLine[] {
  const { lines, output, status, stepId } = step;
  const stageFailed =
    status === "failed" &&
    output !== undefined &&
    !lines.some((line) => line.status === "failed");
  return stageFailed
    ? [...lines, { id: stepId, kind: "command", status: "failed", output }]
    : lines;
}

export function statusText(issue: Issue): string {
  const { status } = issue;
  const current = currentStep(issue);
  switch (status) {
    case "new":
      return "todo";
    case "merged":
      return status;
    case "waiting-approval":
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
  { name: "Needs you", statuses: ["waiting-approval", "failed", "stopped"] },
  { name: "In progress", statuses: ["running"] },
  { name: "Todo", statuses: ["new"] },
  { name: "Done", statuses: ["merged"] },
] as const satisfies { name: string; statuses: IssueStatus[] }[];

export function issueOfThread(
  issues: Record<number, Issue>,
  messageId: string,
): Issue | undefined {
  return Object.values(issues).find(
    (issue) => issue.thread?.threadId === messageId,
  );
}
