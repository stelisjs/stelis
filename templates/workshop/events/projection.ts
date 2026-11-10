import {
  eventUnion,
  projection,
  RunFailed,
  RunStarted,
  RunSucceeded,
  type Envelope,
} from "stelisjs/events";
import { z } from "zod";
import {
  IssueNum,
  SessionStep,
  StepId,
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
  IssueStepEnded,
  IssueStepResumed,
  IssueStepStarted,
  PreviewStarted,
  TrunkMoved,
} from "./events.ts";

export const IssueEvent = eventUnion(
  IssueCreated,
  IssueWritten,
  WorktreeCreated,
  IssueStepStarted,
  IssueStepResumed,
  IssueStepEnded,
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
    onto: z.string().optional(),
  }),
  z.object({ workflow: z.enum(["merge", "preview"]), issueNum: IssueNum }),
]);

export type Phase = Exclude<StepName, SessionStep> | "agent";

export const PHASES: readonly Phase[] = ["setup", "agent", "format", "lint", "test", "commit"];

export const isSession = (step: StepName): step is SessionStep =>
  SessionStep.safeParse(step).success;

const phaseOf = (step: StepName): Phase => (isSession(step) ? "agent" : step);

export type IssueStatus = "new" | "open" | "merged";

export interface Exit {
  finished?: boolean;
  exitCode?: number;
  reason?: string;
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
  onto?: string;
  output?: string;
  sha?: string;
}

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
  agent?: string;
  preview?: Preview;
  merge?: Merge;
}

export interface Issues {
  issues: Record<number, Issue>;
  last: number;
  trunk?: string;
}

export const initial = (): Issues => ({ issues: {}, last: 0 });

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
      !isSession(step.step) && PHASES.indexOf(step.step) > at && step.status !== "running"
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
  rebase: "Rebase",
};

export function sessionName(issue: Issue, session: IssueStep): string {
  if (!isSession(session.step)) return session.step;
  const alike = issue.steps.filter((step) => step.step === session.step);
  const nth = alike.findIndex((step) => step.stepId === session.stepId) + 1;
  const name = SESSION_NAMES[session.step];
  return nth > 1 ? `${name} (${nth})` : name;
}

export const agentOf = (issue: Issue): IssueStep | undefined =>
  issue.steps.find((step) => step.stepId === issue.agent);

export const claudeSessionOf = (issue: Issue): IssueStep | undefined =>
  [agentOf(issue), ...sessionsOf(issue).reverse()].find((session) => session?.sessionId);

export function positions(issue: Issue): Position[] {
  return PHASES.map((phase): Position => {
    const step = phase === "agent" ? agentOf(issue) : stepOf(issue, phase);
    return { phase, status: step?.status ?? "pending" };
  });
}

function locate(issue: Issue) {
  const all = positions(issue);
  const running = all.find((position) => position.status === "running");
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
  };
}

function started(state: Issues, runId: string, raw: Record<string, unknown>): Issues {
  const parsed = RunTags.safeParse(raw);
  if (!parsed.success) return state;
  const tags = parsed.data;
  if ("stepId" in tags)
    return updateStep(state, tags, (step) => ({
      ...step,
      status: "running",
      runId,
      exit: undefined,
      sessionId: tags.sessionId ?? step.sessionId,
      onto: tags.onto ?? step.onto,
    }));
  switch (tags.workflow) {
    case "merge":
      return update(state, tags.issueNum, (issue) =>
        issue.merge ? { ...issue, merge: { ...issue.merge, runId } } : issue,
      );
    case "preview":
      return update(state, tags.issueNum, (issue) => ({
        ...issue,
        preview: { runId, running: true },
      }));
  }
}

export function reduceIssues(state: Issues, event: IssueEvent, envelope: Envelope): Issues {
  switch (event.type) {
    case "IssueCreated": {
      const issue: Issue = {
        ...event.payload,
        createdAt: envelope.timestamp.toISOString(),
        status: "new",
        title: "",
        prompt: "",
        steps: [],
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
    case "IssueStepStarted": {
      const { issueNum, ...started } = event.payload;
      const step: IssueStep = {
        ...started,
        startedAt: envelope.timestamp.toISOString(),
        status: "running",
      };
      return update(state, issueNum, (issue) => ({
        ...issue,
        steps: [...resetAfter(issue, phaseOf(step.step)).steps, step],
        agent: isSession(step.step) ? step.stepId : issue.agent,
      }));
    }
    case "IssueStepResumed": {
      const { issueNum, stepId } = event.payload;
      return update(
        updateStep(state, event.payload, (step) => ({
          ...step,
          status: "running",
          output: undefined,
        })),
        issueNum,
        (issue) => ({ ...resetAfter(issue, "agent"), agent: stepId }),
      );
    }
    case "IssueStepEnded": {
      const { outcome, output, sha } = event.payload;
      return updateStep(state, event.payload, (step) => ({
        ...step,
        status: outcome,
        output,
        sha,
      }));
    }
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
