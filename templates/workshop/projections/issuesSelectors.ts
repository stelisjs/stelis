import {
  isAgentStage,
  isApproval,
  isMergeStage,
  type WorkflowStage,
} from "../events/schema.ts";
import type {
  Issue,
  IssueCard,
  IssueStep,
  MarkdownVersion,
  PlanVersion,
  Run,
  Turn,
} from "./issueProjection.ts";

export const UNSTAGED_SESSION = "empty";

export type Progress = "running" | "failed" | "waiting" | "done";

export const stagesOf = (issue: IssueCard): WorkflowStage[] =>
  issue.workflow?.stages ?? [];

export const stageNamed = (
  issue: IssueCard,
  name: string | undefined,
): WorkflowStage | undefined =>
  stagesOf(issue).find((stage) => stage.name === name);

export const stepOf = (issue: IssueCard, name: string): IssueStep | undefined =>
  issue.steps.findLast((step) => step.step === name);

export function lineage(
  issues: Readonly<Record<number, IssueCard>>,
  issueNum: number,
): number[] {
  const line: number[] = [];
  let at = issues[issueNum];
  while (at) {
    line.push(at.issueNum);
    at = at.parent === undefined ? undefined : issues[at.parent];
  }
  return line;
}

export const planVersionOf = (issue: Issue): PlanVersion | undefined =>
  issue.plans.at(-1);

export const planOf = (issue: Issue): string | undefined =>
  planVersionOf(issue)?.plan;

export const documentOf = (issue: Issue): MarkdownVersion | undefined =>
  issue.documents.at(-1);

export function issueValues(issue: Issue): Record<string, string> {
  const plan = planOf(issue);
  return {
    issueNum: String(issue.issueNum),
    issue: issue.prompt,
    ...(plan === undefined ? {} : { plan }),
  };
}

export const atStep = (issue: IssueCard): IssueStep | undefined =>
  issue.steps.find((step) => step.stepId === issue.at);

export const sessionsOf = (issue: IssueCard): IssueStep[] =>
  issue.steps.filter((step) => step.kind === "agent");

export const openClaude = (run: Run | undefined) =>
  run?.exit === undefined ? run?.runId : undefined;

export const labelOf = (name: string): string => {
  const words = name.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

export function sessionName(issue: IssueCard, session: IssueStep): string {
  if (session.kind !== "agent") {
    return session.step;
  }
  if (session.title) {
    return session.title;
  }
  const named = (step: IssueStep) => step.name ?? step.step;
  const alike = sessionsOf(issue).filter(
    (step) => named(step) === named(session),
  );
  const nth = alike.findIndex((step) => step.stepId === session.stepId) + 1;
  const name =
    named(session) === UNSTAGED_SESSION ? "Session" : labelOf(named(session));
  return nth > 1 ? `${name} (${nth})` : name;
}

export function turnsOf(
  issue: IssueCard,
  stage: "implement" | "commit",
): Turn[] {
  return issue.turns.filter((turn) => {
    const served = issue.steps.find(
      (step) => step.stepId === turn.forStep,
    )?.kind;
    return stage === "implement" ? served !== "commit" : served === "commit";
  });
}

export const stageSession = (
  issue: IssueCard,
  stage: string,
): IssueStep | undefined =>
  sessionsOf(issue).findLast((session) => session.step === stage);

export function staleBy(
  issue: Issue,
  session: IssueStep,
): IssueStep | undefined {
  const turns = turnsOf(issue, "implement");
  const last = turns.findLastIndex((turn) => turn.session === session.stepId);
  if (last < 0 || session.status === "running") {
    return undefined;
  }
  const changed = turns
    .slice(last + 1)
    .find((turn) => turn.session !== session.stepId && Boolean(turn.changes));
  return issue.steps.find((step) => step.stepId === changed?.session);
}

function workLeft(issue: IssueCard): boolean {
  const stages = stagesOf(issue);
  const from = stages.findIndex((stage) => stage.name === issue.next);
  const work =
    from < 0
      ? undefined
      : stages.slice(from).find((stage) => !isApproval(stage));
  return work !== undefined && !isMergeStage(work);
}

export function progress(issue: IssueCard): Progress {
  const at = atStep(issue);
  if (at?.status === "running") {
    return "running";
  }
  if (at?.status === "failed") {
    return "failed";
  }
  return workLeft(issue) ? "waiting" : "done";
}

export function awaitedApproval(issue: IssueCard): string | undefined {
  const next = stageNamed(issue, issue.next);
  const at = atStep(issue);
  const settled =
    at === undefined ||
    ((at.status === "done" || at.status === "skipped") &&
      openClaude(at) === undefined);
  return next && isApproval(next) && settled ? next.name : undefined;
}

const approvalAfter = (issue: IssueCard, stage: WorkflowStage | undefined) => {
  const next = stageNamed(issue, stage?.onSuccess);
  return next && isApproval(next) ? next.approval : undefined;
};

export function savedFor(
  issue: IssueCard,
  stage: string | undefined,
): "plan" | "markdown" | undefined {
  const current = stageNamed(issue, stage);
  const next = stageNamed(issue, current?.onSuccess);
  const approval = approvalAfter(issue, current);
  if (
    approval === "plan" ||
    (next !== undefined &&
      isAgentStage(next) &&
      approvalAfter(issue, next) === "sketch")
  ) {
    return "plan";
  }
  return approval === "markdown" ? "markdown" : undefined;
}

export function runsOf(issue: IssueCard): string[] {
  return [
    ...issue.steps.map(openClaude),
    issue.preview?.running ? issue.preview.runId : undefined,
    issue.merge?.running ? issue.merge.runId : undefined,
  ].filter((runId) => runId !== undefined);
}

export function findIssue<Found extends IssueCard>(state: {
  issues: Record<number, Found>;
}) {
  return (issueNum: number): Found => {
    const issue = state.issues[issueNum];
    if (!issue) {
      throw new Error(`There is no issue #${issueNum}.`);
    }
    return issue;
  };
}

export function findTurn<Found extends IssueCard>(state: {
  issues: Record<number, Found>;
}) {
  return (runId: string): { issue: Found; turn: Turn } | undefined => {
    for (const issue of Object.values(state.issues)) {
      const turn = issue.turns.find((turn) => turn.runId === runId);
      if (turn) {
        return { issue, turn };
      }
    }
    return undefined;
  };
}
