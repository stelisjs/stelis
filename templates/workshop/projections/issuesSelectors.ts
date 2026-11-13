import {
  isAgentOrApproval,
  isAgentStage,
  isApproval,
  isCommitStage,
  isMergeStage,
  type ClaudeOptions,
  type WorkflowStage,
} from "../events/schema.ts";
import type { Issue, Issues, IssueStep, Run, StepStatus, Turn } from "./issuesProjection.ts";

export type Phase = string;

export const AGENT: Phase = "agent";

export const UNSTAGED_SESSION = "empty";

export const stagesOf = (issue: Issue): WorkflowStage[] => issue.workflow?.stages ?? [];

export const stageNamed = (issue: Issue, name: string): WorkflowStage | undefined =>
  stagesOf(issue).find((stage) => stage.name === name);

export const phaseOf = (step: Pick<IssueStep, "step" | "kind">): Phase =>
  step.kind === "agent" || step.kind === "approval" ? AGENT : step.step;

const phasesIn = (stage: WorkflowStage): Phase[] => {
  if (isMergeStage(stage) || isApproval(stage)) {
    return [];
  }
  return [isAgentStage(stage) ? AGENT : stage.name];
};

export const phasesOf = (issue: Issue): Phase[] => [
  ...new Set<Phase>(stagesOf(issue).flatMap(phasesIn)),
];

export function phaseAfter(issue: Issue, phase: Phase): Phase | undefined {
  const phases = phasesOf(issue);
  return phases[phases.indexOf(phase) + 1];
}

export type Stage = "implement" | "commit";

export interface Position {
  phase: Phase;
  status: StepStatus;
}

export type Progress = "running" | "failed" | "waiting" | "done";

export const openClaude = (run: Run | undefined) =>
  run?.exit === undefined ? run?.runId : undefined;

export const stepOf = (issue: Issue, name: string): IssueStep | undefined =>
  issue.steps.findLast((step) => step.step === name);

export const sessionsOf = (issue: Issue): IssueStep[] =>
  issue.steps.filter((step) => step.kind === "agent");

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

export function turnsOf(issue: Issue, stage: Stage): Turn[] {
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

export const commitStage = (issue: Issue): WorkflowStage | undefined =>
  stagesOf(issue).find(isCommitStage);

export const mergeStage = (issue: Issue): WorkflowStage | undefined =>
  stagesOf(issue).find(isMergeStage);

export const previewOf = (issue: Issue): string | undefined =>
  stagesOf(issue).find((stage) => isApproval(stage) && stage.preview !== undefined)?.preview;

export function agentOrApprovalNamed(issue: Issue, name: string) {
  const found = stageNamed(issue, name);
  return found && isAgentOrApproval(found) ? found : undefined;
}

export const stageBefore = (issue: Issue, name: string): WorkflowStage | undefined => {
  const stages = stagesOf(issue);
  const at = stages.findIndex((stage) => stage.name === name);
  return at > 0 ? stages[at - 1] : undefined;
};

const finished = (step: { status: StepStatus } | undefined) =>
  step?.status === "done" || step?.status === "skipped";

export function gatesAgent(issue: Issue, name: string): boolean {
  const next = stageNamed(issue, stageNamed(issue, name)?.onSuccess ?? "");
  return next !== undefined && isAgentStage(next);
}

function inAgentBlock(issue: Issue, stage: WorkflowStage): boolean {
  return isAgentStage(stage) || (isApproval(stage) && gatesAgent(issue, stage.name));
}

export function pendingStage(issue: Issue): string | undefined {
  let after = -1;
  for (const stage of stagesOf(issue)) {
    if (!inAgentBlock(issue, stage)) {
      continue;
    }
    const step = stepOf(issue, stage.name);
    const at = step ? issue.steps.indexOf(step) : -1;
    if (!finished(step) || at < after) {
      return stage.name;
    }
    after = at;
  }
  return undefined;
}

export const stageOptions = (issue: Issue, stage: WorkflowStage): ClaudeOptions => ({
  ...issue.claude,
  ...stage.claude,
});

export const agentOf = (issue: Issue): IssueStep | undefined =>
  issue.steps.find((step) => step.stepId === issue.agent);

export function sessionToResume(
  issue: Issue,
  session: "last" | "new" | undefined,
): IssueStep | undefined {
  const last = session === "last" ? agentOf(issue) : undefined;
  return last?.sessionId ? last : undefined;
}

export const sessionFor = (issue: Issue, step: IssueStep | undefined): IssueStep | undefined =>
  step?.session === undefined
    ? undefined
    : issue.steps.find((session) => session.stepId === step.session);

export function positions(issue: Issue): Position[] {
  return phasesOf(issue).map((phase): Position => {
    const step = phase === AGENT ? agentOf(issue) : stepOf(issue, phase);
    return { phase, status: step?.status ?? "pending" };
  });
}

function locate(issue: Issue) {
  const all = positions(issue);
  const running = all.findLast((position) => position.status === "running");
  const started = all.findLast((position) => position.status !== "pending");
  const current = running ?? started ?? all[0] ?? { phase: AGENT, status: "pending" };
  const staged =
    current.phase === AGENT && current.status === "done" && pendingStage(issue) !== undefined;
  const next = staged || !started ? current.phase : phaseAfter(issue, current.phase);
  return { current, running, next: running ? undefined : next };
}

export const currentPhase = (issue: Issue): Position => locate(issue).current;

export const runningPhase = (issue: Issue): Position | undefined => locate(issue).running;

export const nextPhase = (issue: Issue): Phase | undefined => locate(issue).next;

export function progress(issue: Issue): Progress {
  const { current, running, next } = locate(issue);
  if (running) {
    return "running";
  }
  if (current.status === "failed") {
    return "failed";
  }
  return next ? "waiting" : "done";
}

export function stepBefore(issue: Issue, approval: string): IssueStep | undefined {
  const before = stageBefore(issue, approval);
  if (!before || isMergeStage(before)) {
    return undefined;
  }
  return stepOf(issue, before.name);
}

export function approvalPending(issue: Issue, approval: string): boolean {
  const before = stepBefore(issue, approval);
  if (!before || !finished(before) || openClaude(before)) {
    return false;
  }
  const step = stepOf(issue, approval);
  return step?.status !== "done" || issue.steps.indexOf(step) < issue.steps.indexOf(before);
}

export function gateBefore(issue: Issue, name: string): string | undefined {
  const gate = stageBefore(issue, name);
  return gate && isApproval(gate) ? gate.name : undefined;
}

export function awaitedApproval(issue: Issue): string | undefined {
  const status = progress(issue);
  const next = nextPhase(issue);
  if (status === "waiting" && next === AGENT) {
    const stage = agentOrApprovalNamed(issue, pendingStage(issue) ?? "");
    return stage && isApproval(stage) ? stage.name : undefined;
  }
  const merge = status === "done" ? mergeStage(issue)?.name : undefined;
  const gated = status === "waiting" ? next : merge;
  const gate = gated === undefined ? undefined : gateBefore(issue, gated);
  return gate !== undefined && approvalPending(issue, gate) ? gate : undefined;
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

export const byCreation = (a: Issue, b: Issue) => a.createdAt.localeCompare(b.createdAt);
