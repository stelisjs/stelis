import { isApproval, isMergeStage, type WorkflowStage } from "../events/schema.ts";
import type { Issue, Issues, IssueStep, Run, Turn } from "./issuesProjection.ts";

export const UNSTAGED_SESSION = "empty";

export type Progress = "running" | "failed" | "waiting" | "done";

export const stagesOf = (issue: Issue): WorkflowStage[] => issue.workflow?.stages ?? [];

export const stageNamed = (issue: Issue, name: string | undefined): WorkflowStage | undefined =>
  stagesOf(issue).find((stage) => stage.name === name);

export const stepOf = (issue: Issue, name: string): IssueStep | undefined =>
  issue.steps.findLast((step) => step.step === name);

export const atStep = (issue: Issue): IssueStep | undefined =>
  issue.steps.find((step) => step.stepId === issue.at);

export const sessionsOf = (issue: Issue): IssueStep[] =>
  issue.steps.filter((step) => step.kind === "agent");

export const openClaude = (run: Run | undefined) =>
  run?.exit === undefined ? run?.runId : undefined;

export const labelOf = (name: string): string => {
  const words = name.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export function sessionName(issue: Issue, session: IssueStep): string {
  if (session.kind !== "agent") {
    return session.step;
  }
  const alike = issue.steps.filter((step) => step.step === session.step);
  const nth = alike.findIndex((step) => step.stepId === session.stepId) + 1;
  const name = session.step === UNSTAGED_SESSION ? "Session" : labelOf(session.step);
  return nth > 1 ? `${name} (${nth})` : name;
}

export function turnsOf(issue: Issue, stage: "implement" | "commit"): Turn[] {
  return issue.turns.filter((turn) => {
    const served = issue.steps.find((step) => step.stepId === turn.forStep)?.kind;
    return stage === "implement" ? served !== "commit" : served === "commit";
  });
}

export const stageTurns = (issue: Issue, stage: string): Turn[] =>
  issue.turns.filter(
    (turn) =>
      turn.forStep === undefined &&
      issue.steps.find((step) => step.stepId === turn.session)?.step === stage,
  );

export function sessionToResume(
  issue: Issue,
  session: "last" | "new" | undefined,
): IssueStep | undefined {
  const last =
    session === "last" ? issue.steps.find((step) => step.stepId === issue.agent) : undefined;
  return last?.sessionId ? last : undefined;
}

function workLeft(issue: Issue): boolean {
  const stages = stagesOf(issue);
  const from = stages.findIndex((stage) => stage.name === issue.next);
  const work = from < 0 ? undefined : stages.slice(from).find((stage) => !isApproval(stage));
  return work !== undefined && !isMergeStage(work);
}

export function progress(issue: Issue): Progress {
  const at = atStep(issue);
  if (at?.status === "running") {
    return "running";
  }
  if (at?.status === "failed") {
    return "failed";
  }
  return workLeft(issue) ? "waiting" : "done";
}

export function awaitedApproval(issue: Issue): string | undefined {
  const next = stageNamed(issue, issue.next);
  const at = atStep(issue);
  const settled =
    at === undefined ||
    ((at.status === "done" || at.status === "skipped") && openClaude(at) === undefined);
  return next && isApproval(next) && settled ? next.name : undefined;
}

export function runsOf(issue: Issue): string[] {
  return [
    ...issue.steps.map(openClaude),
    issue.preview?.running ? issue.preview.runId : undefined,
    issue.merge?.running ? issue.merge.runId : undefined,
  ].filter((runId) => runId !== undefined);
}

export function findIssue(state: Issues) {
  return (issueNum: number): Issue => {
    const issue = state.issues[issueNum];
    if (!issue) {
      throw new Error(`There is no issue #${issueNum}.`);
    }
    return issue;
  };
}
