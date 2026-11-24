import type { IssueStatus, StageName } from "../events/schema.ts";
import type { Issue, Step } from "./issues.ts";

export const labelOf = (stage: StageName): string =>
  stage.replace(
    /([a-z])([A-Z])/g,
    (_, end: string, start: string) => `${end} ${start.toLowerCase()}`,
  );

export const currentStep = (issue: Issue): Step | undefined =>
  issue.steps.at(-1);

export const latestStep = (issue: Issue, stage: StageName): Step | undefined =>
  issue.steps.findLast((step) => step.stage === stage);

export function statusText(issue: Issue): string {
  const { status } = issue;
  const current = currentStep(issue);
  switch (status) {
    case "new":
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
  { name: "New", statuses: ["new"] },
  { name: "Done", statuses: ["merged"] },
] as const satisfies { name: string; statuses: IssueStatus[] }[];

export function awaitedApproval(issue: Issue): Step | undefined {
  return issue.status === "waiting-approval" ? currentStep(issue) : undefined;
}

export function issueOfThread(
  issues: Record<number, Issue>,
  messageId: string,
): Issue | undefined {
  return Object.values(issues).find(
    (issue) => issue.thread?.threadId === messageId,
  );
}

export function failedStep(issue: Issue): Step | undefined {
  return issue.status === "failed" ? currentStep(issue) : undefined;
}
