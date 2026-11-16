import {
  CommandFailed,
  CommandHandled,
  CommandRejected,
  eventUnion,
  projection,
  RunFailed,
  RunStarted,
  RunSucceeded,
  SessionTag,
  type Envelope,
} from "stelisjs/events";
import { z } from "zod";
import {
  ApproveStage,
  CommitIssue,
  MergeIssue,
  PreviewIssue,
  ResumeSession,
  RunProjectCommand,
  RunAgentSession,
  StartSession,
} from "../commands/commands.ts";
import {
  isAgentStage,
  IssueNum,
  type IssueUpdate,
  StepId,
  StepResult,
  type ClaudeOptions,
  type StepKind,
  type Workflow,
} from "../events/schema.ts";
import {
  WorktreeCreated,
  IssueCreated,
  IssueDeleted,
  IssueMerged,
  IssueRebased,
  IssueWritten,
  MergeFailed,
  MergeStarted,
  PlanUpserted,
  PreviewStarted,
  TurnChangesRecorded,
} from "../events/events.ts";
import {
  findIssue,
  findTurn,
  runsOf,
  sessionsOf,
  sessionToResume,
  stagesOf,
  UNSTAGED_SESSION,
} from "./issuesSelectors.ts";

export const IssueEvent = eventUnion(
  IssueCreated,
  IssueWritten,
  WorktreeCreated,
  RunProjectCommand,
  RunAgentSession,
  ApproveStage,
  StartSession,
  CommitIssue,
  ResumeSession,
  PlanUpserted,
  CommandHandled,
  CommandFailed,
  CommandRejected,
  IssueRebased,
  PreviewStarted,
  MergeStarted,
  IssueMerged,
  MergeFailed,
  IssueDeleted,
  RunStarted,
  RunSucceeded,
  RunFailed,
  TurnChangesRecorded,
);
export type IssueEvent = z.infer<typeof IssueEvent>;

const RunTags = z.union([
  z.object({
    issueNum: IssueNum,
    stepId: StepId,
    session: SessionTag.optional(),
    forStep: StepId.optional(),
    snapshot: z.string().optional(),
  }),
  z.object({ handler: z.enum([MergeIssue.name, PreviewIssue.name]), issueNum: IssueNum }),
]);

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
  step: string;
  name?: string;
  kind: StepKind;
  status: StepStatus;
  startedAt: string;
  prompt?: string;
  claude?: ClaudeOptions;
  sessionId?: string;
  sessionType?: string;
  session?: string;
  output?: string;
  message?: string;
  sha?: string;
}

export interface Turn extends Run {
  runId: string;
  session: string;
  forStep?: string;
  prompt?: string;
  snapshot?: string;
  changes?: string;
}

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
  workflow?: Workflow;
  plan?: string;
  updates: IssueUpdate[];
  steps: IssueStep[];
  turns: Turn[];
  agent?: string;
  at?: string;
  next?: string;
  preview?: Preview;
  merge?: Merge;
}

interface StepCommand {
  issueNum: number;
  stepId: string;
  stage?: string;
  draft?: IssueStep;
  resuming?: boolean;
  serving?: boolean;
}

export interface Issues {
  issues: Record<number, Issue>;
  last: number;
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

function noted(issue: Issue, status: IssueUpdate["status"], envelope: Envelope): Issue {
  const earlier =
    issue.updates.at(-1)?.status === status ? issue.updates.slice(0, -1) : issue.updates;
  return { ...issue, updates: [...earlier, { time: envelope.timestamp.toISOString(), status }] };
}

function resetAfter(issue: Issue, index: number): Issue {
  const later = new Set(
    stagesOf(issue)
      .slice(index + 1)
      .filter((stage) => !isAgentStage(stage))
      .map(({ name }) => name),
  );
  return {
    ...issue,
    steps: issue.steps.map((step) =>
      later.has(step.step) && step.status !== "running"
        ? { ...step, status: "pending" as const, sha: undefined }
        : step,
    ),
  };
}

function moved(issue: Issue, stepId: string, stage: string | undefined): Issue {
  const stages = stagesOf(issue);
  const index = stages.findIndex(({ name }) => name === stage);
  if (index >= 0) {
    return { ...resetAfter(issue, index), at: stepId, next: stages[index]?.onSuccess };
  }
  if (stage !== undefined) {
    return { ...issue, at: stepId };
  }
  const agents = stages.findLastIndex(isAgentStage);
  const waiting = stages.findIndex(({ name }) => name === issue.next);
  const next = waiting >= 0 && waiting <= agents + 1 ? issue.next : stages[agents + 1]?.name;
  return { ...resetAfter(issue, agents), at: stepId, next };
}

function exited(issue: Issue, runId: string, exit: Exit): Issue {
  if (issue.preview?.runId === runId) {
    return { ...issue, preview: { ...issue.preview, running: false, ...exit } };
  }
  if (issue.merge?.runId === runId) {
    return { ...issue, merge: { ...issue.merge, exit } };
  }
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
  details: Pick<IssueStep, "step" | "name" | "kind" | "prompt" | "claude">,
  route: Pick<StepCommand, "stage" | "serving">,
): Issues {
  if (!state.issues[issueNum]) {
    return state;
  }
  const stepId = envelope.id;
  const draft: IssueStep = {
    stepId,
    status: "running",
    startedAt: envelope.timestamp.toISOString(),
    ...details,
  };
  return acts(state, stepId, { issueNum, stepId, draft, ...route });
}

function acts(state: Issues, commandId: string, command: StepCommand): Issues {
  return { ...state, commands: { ...state.commands, [commandId]: command } };
}

function serves(state: Issues, issueNum: number, forStep: string | undefined, session: string) {
  if (forStep === undefined) {
    return state;
  }
  return updateStep(state, { issueNum, stepId: forStep }, (step) => ({ ...step, session }));
}

function activated(state: Issues, commandId: string | undefined): Issues {
  const command = commandId === undefined ? undefined : state.commands[commandId];
  if (command === undefined || commandId === undefined) {
    return state;
  }
  const { issueNum, stepId, stage, draft, resuming, serving } = command;
  if (!draft && !resuming) {
    return state;
  }
  const settled = acts(state, commandId, { issueNum, stepId });
  const running = draft
    ? update(settled, issueNum, (issue) => ({ ...issue, steps: [...issue.steps, draft] }))
    : updateStep(settled, command, (step) => ({ ...step, status: "running", output: undefined }));
  if (serving) {
    return running;
  }
  return update(running, issueNum, (issue) => {
    const agent = !draft || draft.kind === "agent" ? stepId : issue.agent;
    return { ...moved(issue, stepId, stage), agent };
  });
}

function ended(
  state: Issues,
  commandId: string | undefined,
  end: { rejected: true } | { result?: unknown } | { reason: string },
): Issues {
  const command = commandId === undefined ? undefined : state.commands[commandId];
  if (command === undefined || commandId === undefined) {
    return state;
  }
  const { [commandId]: _, ...commands } = state.commands;
  if ("rejected" in end || ("reason" in end && command.draft)) {
    return { ...state, commands };
  }
  const next = { ...activated(state, commandId), commands };
  if ("reason" in end) {
    return updateStep(next, command, (step) => ({
      ...step,
      status: "failed",
      output: end.reason,
    }));
  }
  const result = StepResult.safeParse(end.result);
  if (!result.success) {
    return next;
  }
  const { outcome, output, sha, message } = result.data;
  return updateStep(next, command, (step) => ({
    ...step,
    status: outcome,
    output,
    sha,
    message: command.serving ? step.message : message,
  }));
}

function started(state: Issues, runId: string, raw: Record<string, unknown>): Issues {
  const parsed = RunTags.safeParse(raw);
  if (!parsed.success) {
    return state;
  }
  const tags = parsed.data;
  if ("stepId" in tags) {
    const { issueNum, stepId, forStep, session, snapshot } = tags;
    const prompt = session?.prompt;
    const running = updateStep(state, tags, (step) => ({
      ...step,
      status: "running",
      runId,
      exit: undefined,
      output: undefined,
      ...(session && {
        sessionId: session.id,
        sessionType: step.sessionType ?? session.type,
        claude: {
          model: session.model,
          effort: session.effort,
          permissionMode: session.permissionMode,
        },
      }),
    }));
    return update(running, issueNum, (issue) =>
      sessionsOf(issue).some((session) => session.stepId === stepId)
        ? {
            ...issue,
            turns: [...issue.turns, { runId, session: stepId, forStep, prompt, snapshot }],
          }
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
      const createdAt = envelope.timestamp.toISOString();
      const issue: Issue = {
        ...event.payload,
        createdAt,
        status: "new",
        title: "",
        prompt: "",
        updates: [{ time: createdAt, status: "issue created" }],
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
      return update(state, issueNum, (issue) =>
        noted(
          { ...issue, prompt: prompt ?? issue.prompt, title: title ?? issue.title },
          "issue updated",
          envelope,
        ),
      );
    }
    case "WorktreeCreated": {
      const { issueNum, ...started } = event.payload;
      const next = started.workflow.stages[0]?.name;
      return update(state, issueNum, (issue) =>
        noted({ ...issue, ...started, status: "open", next }, "issue started", envelope),
      );
    }
    case "RunProjectCommand": {
      const { issueNum, stage = "command" } = event.payload;
      return starts(state, envelope, issueNum, { step: stage, kind: "command" }, { stage });
    }
    case "RunAgentSession": {
      const { issueNum, stage, name, session } = event.payload;
      const issue = state.issues[issueNum];
      if (!issue) {
        return state;
      }
      const resumed = sessionToResume(issue, session);
      if (resumed) {
        return acts(state, envelope.id, {
          issueNum,
          stepId: resumed.stepId,
          stage,
          resuming: true,
        });
      }
      const claude = { ...issue.claude, ...event.payload.claude };
      const step = stage ?? UNSTAGED_SESSION;
      return starts(state, envelope, issueNum, { step, name, kind: "agent", claude }, { stage });
    }
    case "ApproveStage": {
      const { issueNum, stage } = event.payload;
      return starts(state, envelope, issueNum, { step: stage, kind: "approval" }, { stage });
    }
    case "StartSession": {
      const { issueNum, stage, prompt, forStep } = event.payload;
      const claude = event.payload.claude ?? state.issues[issueNum]?.claude ?? {};
      const name = state.issues[issueNum]?.steps.find(({ stepId }) => stepId === forStep)?.step;
      const step = stage ?? UNSTAGED_SESSION;
      const session = { step, name, kind: "agent" as const, prompt, claude };
      const started = starts(state, envelope, issueNum, session, {
        stage,
        serving: forStep !== undefined,
      });
      return serves(started, issueNum, forStep, envelope.id);
    }
    case "CommitIssue": {
      const { issueNum, stage = "commit" } = event.payload;
      return starts(state, envelope, issueNum, { step: stage, kind: "commit" }, { stage });
    }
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
    case "stelis.CommandHandled":
      return ended(state, event.payload.commandId, { result: event.payload.result });
    case "stelis.CommandFailed":
      return ended(state, event.payload.commandId, { reason: event.payload.reason });
    case "stelis.CommandRejected":
      return ended(state, event.payload.commandId, { rejected: true });
    case "PlanUpserted": {
      const { issueNum, plan } = event.payload;
      return update(state, issueNum, (issue) =>
        noted(
          { ...issue, plan },
          issue.plan === undefined ? "plan created" : "plan updated",
          envelope,
        ),
      );
    }
    case "IssueRebased": {
      const { issueNum, base } = event.payload;
      return update(state, issueNum, (issue) => ({ ...issue, base }));
    }
    case "PreviewStarted": {
      const { issueNum } = event.payload;
      return update(state, issueNum, (issue) => ({ ...issue, preview: { running: true } }));
    }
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
    case "TurnChangesRecorded": {
      const { runId, changes } = event.payload;
      const found = findTurn(state)(runId);
      if (!found) {
        return state;
      }
      return update(state, found.issue.issueNum, (issue) => ({
        ...issue,
        turns: issue.turns.map((turn) => (turn.runId === runId ? { ...turn, changes } : turn)),
      }));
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
  findIssue,
  findTurn,
});
