import {
  CommandFailed,
  CommandHandled,
  CommandRejected,
  endedStepLine,
  eventUnion,
  ExecuteCliCommand,
  projection,
  RunAgentSession,
  RunStarted,
  sessionTagOf,
  startedStepLine,
  type Envelope,
  type StepLine,
} from "stelisjs/events";
import { z } from "zod";
import * as commands from "../commands/commands.ts";
import {
  IssueCreated,
  IssueDeleted,
  IssueMerged,
  IssueStarted,
  IssueTagged,
  IssueWritten,
  PlanUpserted,
  SuggestionApproved,
} from "../events/events.ts";
import {
  StageName,
  StepRef,
  type IssueStatus,
  type IssueThread,
  type StageCommand,
  type StageModels,
  type StepStatus,
} from "../events/schema.ts";

const StageResult = z.object({
  message: z.string().optional(),
  sha: z.string().optional(),
});

export const IssueEvent = eventUnion(
  IssueCreated,
  IssueWritten,
  IssueTagged,
  IssueStarted,
  PlanUpserted,
  IssueMerged,
  IssueDeleted,
  SuggestionApproved,
  commands.Setup,
  commands.Plan,
  commands.Implement,
  commands.Simplify,
  commands.Review,
  commands.Format,
  commands.Lint,
  commands.Test,
  commands.Commit,
  commands.Merge,
  ExecuteCliCommand,
  RunAgentSession,
  CommandHandled,
  CommandFailed,
  CommandRejected,
  RunStarted,
);
export type IssueEvent = z.infer<typeof IssueEvent>;

export interface Step {
  stepId: string;
  stage: StageName;
  status: StepStatus;
  startedAt: string;
  endedAt?: string;
  prompt?: string;
  output?: string;
  message?: string;
  sha?: string;
  runId?: string;
  sessionId?: string;
  lines: StepLine[];
}

export interface Issue {
  issueNum: number;
  status: IssueStatus;
  createdAt: string;
  title: string;
  prompt: string;
  tags: string[];
  stages: StageName[];
  models: StageModels;
  branch?: string;
  worktree?: string;
  merged?: { base: string; sha: string };
  steps: Step[];
  plan?: string;
  thread?: IssueThread;
}

export interface Issues {
  issues: Record<number, Issue>;
  last: number;
  approvedSuggestions: Record<string, number>;
}

export const initialIssues = (): Issues => ({
  issues: {},
  last: 0,
  approvedSuggestions: {},
});

export const tagsInUse = (issues: Record<number, Issue>): string[] =>
  [...new Set(Object.values(issues).flatMap(({ tags }) => tags))].toSorted();

export function nextStage(
  issue: Issue,
  stage: StageName,
): StageName | undefined {
  const at = issue.stages.indexOf(stage);
  return at === -1 ? undefined : issue.stages[at + 1];
}

export function canAutoExecute(issue: Issue, command: StageCommand): boolean {
  return command !== commands.Merge;
}

const STEP_COMMANDS: string[] = [ExecuteCliCommand.name, RunAgentSession.name];

export function reduceIssues(
  state: Issues,
  event: IssueEvent,
  envelope: Envelope,
): Issues {
  const time = envelope.timestamp.toISOString();
  if (
    (event.type === "stelis.CommandHandled" ||
      event.type === "stelis.CommandFailed" ||
      event.type === "stelis.CommandRejected") &&
    STEP_COMMANDS.includes(event.payload.command)
  ) {
    return endLine(state, envelope);
  }
  switch (event.type) {
    case "IssueCreated": {
      const { issueNum, thread } = event.payload;
      const issue: Issue = {
        issueNum,
        status: "new",
        createdAt: time,
        title: "",
        prompt: "",
        tags: [],
        stages: [],
        models: {},
        steps: [],
        ...(thread === undefined ? {} : { thread }),
      };
      return {
        ...state,
        issues: { ...state.issues, [issueNum]: issue },
        last: Math.max(state.last, issueNum),
      };
    }
    case "IssueWritten": {
      const { issueNum, title, prompt } = event.payload;
      return update(state, issueNum, (issue) => ({
        ...issue,
        title: title ?? issue.title,
        prompt: prompt ?? issue.prompt,
      }));
    }
    case "IssueTagged": {
      const { issueNum, tags } = event.payload;
      return update(state, issueNum, (issue) => ({ ...issue, tags }));
    }
    case "IssueStarted": {
      const { issueNum, ...started } = event.payload;
      return update(state, issueNum, (issue) => ({ ...issue, ...started }));
    }
    case "PlanUpserted": {
      const { issueNum, plan } = event.payload;
      return update(state, issueNum, (issue) => ({ ...issue, plan }));
    }
    case "IssueMerged": {
      const { issueNum, base, sha } = event.payload;
      return update(state, issueNum, (issue) => ({
        ...issue,
        status: "merged",
        merged: { base, sha },
      }));
    }
    case "IssueDeleted": {
      const { [event.payload.issueNum]: _, ...issues } = state.issues;
      return { ...state, issues };
    }
    case "SuggestionApproved": {
      const { suggestion, issueNum } = event.payload;
      return {
        ...state,
        approvedSuggestions: {
          ...state.approvedSuggestions,
          [suggestion]: issueNum,
        },
      };
    }
    case "stelis.CommandHandled": {
      const done = StageResult.safeParse(event.payload.result ?? {});
      return updateStep(state, stepOf(state, event.payload), (step) => ({
        ...step,
        ...(done.success ? done.data : {}),
        status: "done",
        endedAt: time,
      }));
    }
    case "stelis.CommandFailed": {
      return updateStep(state, stepOf(state, event.payload), (step) => ({
        ...step,
        status: "failed",
        output: event.payload.reason,
        endedAt: time,
      }));
    }
    case "stelis.CommandRejected": {
      const ref = stepOf(state, event.payload);
      return ref === undefined
        ? state
        : update(state, ref.issueNum, (issue) => ({
            ...issue,
            steps: issue.steps.filter(({ stepId }) => stepId !== ref.stepId),
          }));
    }
    case "stelis.ExecuteCliCommand":
    case "stelis.RunAgentSession": {
      const ref = StepRef.safeParse(event.payload.tags);
      const line = startedStepLine(envelope);
      return ref.success && line !== undefined
        ? updateStep(state, ref.data, (step) => ({
            ...step,
            lines: [...step.lines, line],
          }))
        : state;
    }
    case "stelis.RunStarted": {
      const { runId, tags } = event.payload;
      const ref = StepRef.safeParse(tags);
      if (!ref.success) {
        return state;
      }
      const session = sessionTagOf(tags);
      return updateStep(state, ref.data, (step) => ({
        ...step,
        runId,
        sessionId: session?.id ?? step.sessionId,
      }));
    }
    default: {
      const { issueNum } = event.payload;
      const prompt = "prompt" in event.payload && event.payload.prompt;
      return update(state, issueNum, (issue) => ({
        ...issue,
        steps: [
          ...issue.steps,
          {
            stepId: envelope.id,
            stage: StageName.parse(event.type),
            status: "running",
            startedAt: time,
            lines: [],
            ...(prompt ? { prompt } : {}),
          },
        ],
      }));
    }
  }
}

function stepOf(
  state: Issues,
  { commandId, command }: { commandId: string; command: string },
): StepRef | undefined {
  if (!StageName.safeParse(command).success) {
    return undefined;
  }
  const issue = Object.values(state.issues).find(({ steps }) =>
    steps.some(({ stepId }) => stepId === commandId),
  );
  return issue && { issueNum: issue.issueNum, stepId: commandId };
}

function endLine(state: Issues, outcome: Envelope): Issues {
  for (const { issueNum, steps } of Object.values(state.issues)) {
    for (const { stepId, lines } of steps) {
      const ended = lines.map((line) => endedStepLine(line, outcome));
      if (ended.some((line, at) => line !== lines[at])) {
        return updateStep(state, { issueNum, stepId }, (step) => ({
          ...step,
          lines: ended,
        }));
      }
    }
  }
  return state;
}

function update(
  state: Issues,
  issueNum: number,
  change: (issue: Issue) => Issue,
): Issues {
  const issue = state.issues[issueNum];
  if (issue === undefined) {
    return state;
  }
  const changed = change(issue);
  const current = changed.steps.at(-1);
  const next = current && nextStage(changed, current.stage);
  let status: IssueStatus;
  if (changed.status === "merged") {
    status = "merged";
  } else if (changed.stages.length === 0) {
    status = "new";
  } else if (current?.status === "failed") {
    status = "failed";
  } else if (current?.status !== "done") {
    status = "running";
  } else if (next === undefined) {
    status = "stopped";
  } else if (canAutoExecute(changed, commands[next])) {
    status = "running";
  } else {
    status = "waiting-approval";
  }
  return {
    ...state,
    issues: { ...state.issues, [issueNum]: { ...changed, status } },
  };
}

function updateStep(
  state: Issues,
  ref: StepRef | undefined,
  change: (step: Step) => Step,
): Issues {
  return ref === undefined
    ? state
    : update(state, ref.issueNum, (issue) => ({
        ...issue,
        steps: issue.steps.map((step) =>
          step.stepId === ref.stepId ? change(step) : step,
        ),
      }));
}

export const issues = projection(IssueEvent, {
  initial: initialIssues,
  reduce: reduceIssues,
});
