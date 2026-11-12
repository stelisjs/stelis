import {
  CommandFailed,
  CommandHandled,
  CommandRejected,
  eventUnion,
  projection,
  RunFailed,
  RunStarted,
  RunSucceeded,
  type Envelope,
} from "stelisjs/events";
import { z } from "zod";
import {
  AbortRebase,
  CommitIssue,
  ImplementIssue,
  MergeIssue,
  PreviewIssue,
  RebaseIssue,
  ResolveRebase,
  ResumeSession,
  RunProjectCommand,
  SetupWorktree,
  StartSession,
} from "../commands/commands.ts";
import {
  IssueNum,
  SessionStep,
  StepId,
  StepResult,
  type ClaudeOptions,
  type MergeCheck,
  type StepName,
} from "./schema.ts";
import {
  WorktreeCreated,
  IssueCreated,
  IssueDeleted,
  IssueMerged,
  IssueRebased,
  IssueWritten,
  MergeFailed,
  MergeStarted,
  PreviewStarted,
  TrunkMoved,
} from "./events.ts";

export const IssueEvent = eventUnion(
  IssueCreated,
  IssueWritten,
  WorktreeCreated,
  SetupWorktree,
  RunProjectCommand,
  ImplementIssue,
  StartSession,
  CommitIssue,
  RebaseIssue,
  ResumeSession,
  ResolveRebase,
  AbortRebase,
  CommandHandled,
  CommandFailed,
  CommandRejected,
  IssueRebased,
  PreviewStarted,
  TrunkMoved,
  MergeStarted,
  IssueMerged,
  MergeFailed,
  IssueDeleted,
  RunStarted,
  RunSucceeded,
  RunFailed,
);
export type IssueEvent = z.infer<typeof IssueEvent>;

const RunTags = z.union([
  z.object({
    issueNum: IssueNum,
    stepId: StepId,
    sessionId: z.string().optional(),
    forStep: StepId.optional(),
    prompt: z.string().optional(),
  }),
  z.object({ handler: z.enum([MergeIssue.name, PreviewIssue.name]), issueNum: IssueNum }),
]);

export type Phase = "setup" | "agent" | "format" | "lint" | "test" | "commit";

export const PHASES: readonly Phase[] = ["setup", "agent", "format", "lint", "test", "commit"];

export const isSession = (step: StepName): step is SessionStep =>
  SessionStep.safeParse(step).success;

const phaseOf = (step: StepName): Phase => (isSession(step) || step === "rebase" ? "agent" : step);

export type IssueStatus = "new" | "open" | "merged";

export interface Exit {
  finished?: boolean;
  exitCode?: number;
  reason?: string;
  stopped?: boolean;
}

export interface Run {
  runId?: string;
  exit?: Exit;
}

export interface Preview extends Exit {
  runId?: string;
  running: boolean;
}

export type StepStatus = "pending" | "running" | "done" | "failed" | "skipped";

export interface IssueStep extends Run {
  stepId: string;
  step: StepName;
  status: StepStatus;
  startedAt: string;
  prompt?: string;
  claude?: ClaudeOptions;
  sessionId?: string;
  session?: string;
  output?: string;
  sha?: string;
}

export interface Turn extends Run {
  runId: string;
  session: string;
  forStep?: string;
  prompt?: string;
}

export type Stage = "implement" | "commit" | "rebase";

export interface Position {
  phase: Phase;
  status: StepStatus;
}

export type Progress = "running" | "failed" | "waiting" | "done";

export interface Merge extends Run {
  into: string;
  running: boolean;
  head?: string;
  sha?: string;
  reason?: string;
}

export interface Issue {
  issueNum: number;
  createdAt: string;
  status: IssueStatus;
  title: string;
  prompt: string;
  branch?: string;
  worktree?: string;
  base?: string;
  claude?: ClaudeOptions;
  steps: IssueStep[];
  turns: Turn[];
  agent?: string;
  preview?: Preview;
  merge?: Merge;
}

interface StepCommand {
  issueNum: number;
  stepId: string;
  draft?: IssueStep;
  resuming?: boolean;
  serving?: boolean;
}

export interface Issues {
  issues: Record<number, Issue>;
  last: number;
  trunk?: string;
  commands: Record<string, StepCommand>;
}

export const initial = (): Issues => ({ issues: {}, last: 0, commands: {} });

function update(state: Issues, issueNum: number, change: (issue: Issue) => Issue): Issues {
  const issue = state.issues[issueNum];
  return issue ? { ...state, issues: { ...state.issues, [issueNum]: change(issue) } } : state;
}

function updateStep(
  state: Issues,
  ref: { issueNum: number; stepId: string },
  change: (step: IssueStep) => IssueStep,
): Issues {
  return update(state, ref.issueNum, (issue) => ({
    ...issue,
    steps: issue.steps.map((step) => (step.stepId === ref.stepId ? change(step) : step)),
  }));
}

function resetAfter(issue: Issue, phase: Phase): Issue {
  const at = PHASES.indexOf(phase);
  return {
    ...issue,
    steps: issue.steps.map((step) =>
      phaseOf(step.step) !== "agent" &&
      PHASES.indexOf(phaseOf(step.step)) > at &&
      step.status !== "running"
        ? { ...step, status: "pending" as const, sha: undefined }
        : step,
    ),
  };
}

export const openClaude = (run: Run | undefined) =>
  run?.exit === undefined ? run?.runId : undefined;

export const stepOf = (issue: Issue, name: StepName): IssueStep | undefined =>
  issue.steps.findLast((step) => step.step === name);

export const sessionsOf = (issue: Issue): IssueStep[] =>
  issue.steps.filter((step) => isSession(step.step));

const SESSION_NAMES: Record<SessionStep, string> = {
  implement: "Implement",
  empty: "Session",
};

export function sessionName(issue: Issue, session: IssueStep): string {
  if (!isSession(session.step)) return session.step;
  const alike = issue.steps.filter((step) => step.step === session.step);
  const nth = alike.findIndex((step) => step.stepId === session.stepId) + 1;
  const name = SESSION_NAMES[session.step];
  return nth > 1 ? `${name} (${nth})` : name;
}

export function turnsOf(issue: Issue, stage: Stage): Turn[] {
  return issue.turns.filter((turn) => {
    const served = issue.steps.find((step) => step.stepId === turn.forStep)?.step;
    return stage === "implement" ? served !== "commit" : served === stage;
  });
}

export const agentOf = (issue: Issue): IssueStep | undefined =>
  issue.steps.find((step) => step.stepId === issue.agent);

export const sessionFor = (issue: Issue, step: IssueStep | undefined): IssueStep | undefined =>
  step?.session === undefined
    ? undefined
    : issue.steps.find((session) => session.stepId === step.session);

export function conflicted(issue: Issue): IssueStep | undefined {
  const rebase = stepOf(issue, "rebase");
  if (rebase?.status !== "running" || openClaude(rebase)) return undefined;
  return openClaude(sessionFor(issue, rebase)) ? undefined : rebase;
}

export function positions(issue: Issue): Position[] {
  return PHASES.map((phase): Position => {
    const step = phase === "agent" ? agentOf(issue) : stepOf(issue, phase);
    return { phase, status: step?.status ?? "pending" };
  });
}

function locate(issue: Issue) {
  const all = positions(issue);
  const running = all.findLast((position) => position.status === "running");
  const current = running ?? all.findLast((position) => position.status !== "pending") ?? all[0]!;
  return { current, running, next: running ? undefined : all[all.indexOf(current) + 1]?.phase };
}

export const currentPhase = (issue: Issue): Position => locate(issue).current;

export const runningPhase = (issue: Issue): Position | undefined => locate(issue).running;

export const nextPhase = (issue: Issue): Phase | undefined => locate(issue).next;

export function progress(issue: Issue): Progress {
  const { current, running, next } = locate(issue);
  if (running) return "running";
  if (current.status === "failed") return "failed";
  return next ? "waiting" : "done";
}

export function committed(issue: Issue): boolean {
  const status = stepOf(issue, "commit")?.status;
  return status === "done" || status === "skipped";
}

export const needsRebase = (issue: Issue, mergeCheck: MergeCheck | undefined) =>
  issue.status === "open" && mergeCheck?.mergeable === false;

export function runsOf(issue: Issue): string[] {
  return [
    ...issue.steps.map(openClaude),
    issue.preview?.running ? issue.preview.runId : undefined,
    issue.merge?.running ? issue.merge.runId : undefined,
  ].filter((runId) => runId !== undefined);
}

function exited(issue: Issue, runId: string, exit: Exit): Issue {
  if (issue.preview?.runId === runId)
    return { ...issue, preview: { ...issue.preview, running: false, ...exit } };
  if (issue.merge?.runId === runId) return { ...issue, merge: { ...issue.merge, exit } };
  return {
    ...issue,
    steps: issue.steps.map((step) => (step.runId === runId ? { ...step, exit } : step)),
    turns: issue.turns.map((turn) => (turn.runId === runId ? { ...turn, exit } : turn)),
  };
}

function starts(
  state: Issues,
  envelope: Envelope,
  issueNum: number,
  step: StepName,
  details: { prompt?: string; claude?: ClaudeOptions } = {},
  serving = false,
): Issues {
  if (!state.issues[issueNum]) return state;
  const stepId = envelope.id;
  const draft: IssueStep = {
    stepId,
    step,
    status: "running",
    startedAt: envelope.timestamp.toISOString(),
    ...details,
  };
  return acts(state, stepId, { issueNum, stepId, draft, serving });
}

function acts(state: Issues, commandId: string, command: StepCommand): Issues {
  return { ...state, commands: { ...state.commands, [commandId]: command } };
}

function serves(state: Issues, issueNum: number, forStep: string | undefined, session: string) {
  if (forStep === undefined) return state;
  return updateStep(state, { issueNum, stepId: forStep }, (step) => ({ ...step, session }));
}

function activated(state: Issues, commandId: string | undefined): Issues {
  const command = commandId === undefined ? undefined : state.commands[commandId];
  if (command === undefined || commandId === undefined) return state;
  const { issueNum, stepId, draft, resuming, serving } = command;
  const settled = acts(state, commandId, { issueNum, stepId });
  if (draft)
    return update(settled, issueNum, (issue) => {
      if (serving) return { ...issue, steps: [...issue.steps, draft] };
      const phase = phaseOf(draft.step);
      const reset = resetAfter(issue, phase);
      const agent = phase === "agent" ? stepId : issue.agent;
      return { ...reset, steps: [...reset.steps, draft], agent };
    });
  if (!resuming) return state;
  const resumed = updateStep(settled, command, (step) => ({
    ...step,
    status: "running",
    output: undefined,
  }));
  return serving
    ? resumed
    : update(resumed, issueNum, (issue) => ({ ...resetAfter(issue, "agent"), agent: stepId }));
}

function ended(
  state: Issues,
  commandId: string | undefined,
  end: { rejected: true } | { result?: unknown } | { reason: string },
): Issues {
  const command = commandId === undefined ? undefined : state.commands[commandId];
  if (command === undefined || commandId === undefined) return state;
  const { [commandId]: _, ...commands } = state.commands;
  if ("rejected" in end || ("reason" in end && command.draft)) return { ...state, commands };
  const next = { ...activated(state, commandId), commands };
  if ("reason" in end)
    return updateStep(next, command, (step) => ({
      ...step,
      status: "failed",
      output: end.reason,
    }));
  const result = StepResult.safeParse(end.result);
  if (!result.success) return next;
  const { outcome, output, sha } = result.data;
  return updateStep(next, command, (step) => ({ ...step, status: outcome, output, sha }));
}

function started(state: Issues, runId: string, raw: Record<string, unknown>): Issues {
  const parsed = RunTags.safeParse(raw);
  if (!parsed.success) return state;
  const tags = parsed.data;
  if ("stepId" in tags) {
    const { issueNum, stepId, forStep, prompt } = tags;
    const running = updateStep(state, tags, (step) => ({
      ...step,
      status: "running",
      runId,
      exit: undefined,
      output: undefined,
      sessionId: tags.sessionId ?? step.sessionId,
    }));
    return update(running, issueNum, (issue) =>
      sessionsOf(issue).some((session) => session.stepId === stepId)
        ? { ...issue, turns: [...issue.turns, { runId, session: stepId, forStep, prompt }] }
        : issue,
    );
  }
  switch (tags.handler) {
    case MergeIssue.name:
      return update(state, tags.issueNum, (issue) =>
        issue.merge ? { ...issue, merge: { ...issue.merge, runId } } : issue,
      );
    case PreviewIssue.name:
      return update(state, tags.issueNum, (issue) => ({
        ...issue,
        preview: { runId, running: true },
      }));
  }
}

const FAILURES = new Set<string>([CommandFailed.name, CommandRejected.name]);

export function reduceIssues(state: Issues, event: IssueEvent, envelope: Envelope): Issues {
  const next = FAILURES.has(event.type) ? state : activated(state, envelope.causationId);
  return reduceEntry(next, event, envelope);
}

function reduceEntry(state: Issues, event: IssueEvent, envelope: Envelope): Issues {
  switch (event.type) {
    case "IssueCreated": {
      const issue: Issue = {
        ...event.payload,
        createdAt: envelope.timestamp.toISOString(),
        status: "new",
        title: "",
        prompt: "",
        steps: [],
        turns: [],
      };
      return {
        ...state,
        issues: { ...state.issues, [issue.issueNum]: issue },
        last: Math.max(state.last, issue.issueNum),
      };
    }
    case "IssueWritten": {
      const { issueNum, prompt, title } = event.payload;
      return update(state, issueNum, (issue) => ({ ...issue, prompt, title }));
    }
    case "WorktreeCreated": {
      const { issueNum, ...started } = event.payload;
      return update(state, issueNum, (issue) => ({ ...issue, ...started, status: "open" }));
    }
    case "SetupWorktree":
      return starts(state, envelope, event.payload.issueNum, "setup");
    case "RunProjectCommand":
      return starts(state, envelope, event.payload.issueNum, event.payload.command);
    case "ImplementIssue": {
      const { issueNum, claude } = event.payload;
      return starts(state, envelope, issueNum, "implement", {
        claude: claude ?? state.issues[issueNum]?.claude ?? {},
      });
    }
    case "StartSession": {
      const { issueNum, prompt, claude, forStep } = event.payload;
      const details = { prompt, claude: claude ?? state.issues[issueNum]?.claude ?? {} };
      const serving = forStep !== undefined;
      const started = starts(state, envelope, issueNum, "empty", details, serving);
      return serves(started, issueNum, forStep, envelope.id);
    }
    case "CommitIssue":
      return starts(state, envelope, event.payload.issueNum, "commit");
    case "RebaseIssue":
      return starts(state, envelope, event.payload.issueNum, "rebase");
    case "ResumeSession": {
      const { issueNum, stepId, forStep } = event.payload;
      const serving = forStep !== undefined;
      return serves(
        acts(state, envelope.id, { issueNum, stepId, resuming: true, serving }),
        issueNum,
        forStep,
        stepId,
      );
    }
    case "ResolveRebase":
    case "AbortRebase": {
      const { issueNum, stepId } = event.payload;
      return acts(state, envelope.id, { issueNum, stepId });
    }
    case "stelis.CommandHandled":
      return ended(state, event.payload.commandId, { result: event.payload.result });
    case "stelis.CommandFailed":
      return ended(state, event.payload.commandId, { reason: event.payload.reason });
    case "stelis.CommandRejected":
      return ended(state, event.payload.commandId, { rejected: true });
    case "IssueRebased": {
      const { issueNum, base } = event.payload;
      return update(state, issueNum, (issue) => ({ ...issue, base }));
    }
    case "PreviewStarted": {
      const { issueNum } = event.payload;
      return update(state, issueNum, (issue) => ({ ...issue, preview: { running: true } }));
    }
    case "TrunkMoved":
      return { ...state, trunk: event.payload.sha };
    case "MergeStarted": {
      const { issueNum, into } = event.payload;
      return update(state, issueNum, (issue) => ({ ...issue, merge: { into, running: true } }));
    }
    case "IssueMerged": {
      const { issueNum, head, sha } = event.payload;
      return update(state, issueNum, (issue) =>
        issue.merge
          ? { ...issue, status: "merged", merge: { ...issue.merge, running: false, head, sha } }
          : issue,
      );
    }
    case "MergeFailed": {
      const { issueNum, reason } = event.payload;
      return update(state, issueNum, (issue) =>
        issue.merge ? { ...issue, merge: { ...issue.merge, running: false, reason } } : issue,
      );
    }
    case "IssueDeleted": {
      const { [event.payload.issueNum]: _, ...rest } = state.issues;
      return { ...state, issues: rest };
    }
    case "stelis.RunStarted":
      return started(state, event.payload.runId, event.payload.tags);
    case "stelis.RunSucceeded":
    case "stelis.RunFailed": {
      const { runId, data } = event.payload;
      const exitCode = typeof data["exitCode"] === "number" ? data["exitCode"] : undefined;
      const exit: Exit = {
        finished: exitCode === undefined ? event.type === "stelis.RunSucceeded" : exitCode === 0,
        exitCode,
        reason: typeof data["reason"] === "string" ? data["reason"] : undefined,
        ...(data["stopped"] === true ? { stopped: true } : {}),
      };
      const owner = Object.values(state.issues).find((issue) => runsOf(issue).includes(runId));
      return owner ? update(state, owner.issueNum, (issue) => exited(issue, runId, exit)) : state;
    }
  }
}

export const issues = projection(IssueEvent, {
  initial,
  reduce: reduceIssues,
  findIssue: (state) => (issueNum: number) => {
    const issue = state.issues[issueNum];
    if (!issue) throw new Error(`There is no issue #${issueNum}.`);
    return issue;
  },
});

export const byCreation = (a: Issue, b: Issue) => a.createdAt.localeCompare(b.createdAt);
