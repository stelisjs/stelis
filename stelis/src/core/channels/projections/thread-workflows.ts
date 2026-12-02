import type { Envelope } from "../../eventsourcing/definitions/event.js";
import { projection } from "../../eventsourcing/definitions/projection.js";
import {
  endedStepLine,
  startedStepLine,
  stepLineEntries,
  type StepLine,
} from "../../runs/projections/step-line.js";
import { ExecuteCliCommand } from "../../system/commands/stelis-commands.js";
import { BOT_SESSION_RUN_TYPE } from "../../system/definitions/stelis-runs.js";
import {
  ChannelMessageSent,
  ChannelSystemMessagePosted,
  CommandFailed,
  CommandHandled,
  CommandRejected,
  RunStarted,
  ThreadStageEnded,
  ThreadStageMessage,
  ThreadStageStarted,
  ThreadWorkflowEnded,
  ThreadWorkflowStarted,
  type ThreadStage,
} from "../../system/events/stelis-events.js";

export interface ThreadStep {
  stepId: string;
  workflow: string;
  stage: string;
  status: "running" | "succeeded" | "failed";
  startedAt: string;
  endedAt?: string;
  bot?: string;
  /** The system message that started a bot stage. */
  prompt?: string;
  /** The bot's done message that ended its stage. */
  message?: string;
  messageId?: string;
  /** Why a stage failed. */
  output?: string;
  runId?: string;
  stopped?: true;
  lines: StepLine[];
}

export interface ThreadWorkflowRun {
  channelId: string;
  threadId: string;
  workflow: string;
  status: "running" | "succeeded" | "failed";
  stopped?: true;
  stages: ThreadStage[];
  input: Record<string, unknown>;
  steps: ThreadStep[];
  /** The nested workflows whose latest run in the thread succeeded. */
  done: string[];
  /** Messages by id and bot sessions by bot that a stage event names, which can come before it. */
  pending: {
    messages: Record<string, string>;
    sessions: Record<string, string>;
  };
}

export type ThreadWorkflows = Readonly<Record<string, ThreadWorkflowRun>>;

/** What a projection reads to fold thread workflows. */
export const threadWorkflowEntries = [
  ThreadWorkflowStarted,
  ThreadStageStarted,
  ThreadStageEnded,
  ThreadWorkflowEnded,
  ChannelSystemMessagePosted,
  ChannelMessageSent,
  RunStarted,
  ...stepLineEntries,
] as const;

const lineEnds = new Set<string>([
  CommandHandled.name,
  CommandFailed.name,
  CommandRejected.name,
]);

export function foldThreadWorkflows(
  state: ThreadWorkflows,
  entry: Envelope,
): ThreadWorkflows {
  const at = entry.timestamp.toISOString();
  if (ThreadWorkflowStarted.is(entry)) {
    const { channelId, threadId, workflow, stages, input } = entry.payload;
    const rerun = new Set(stages.map((stage) => stage.workflow));
    const done = (state[threadId]?.done ?? []).filter((id) => !rerun.has(id));
    return {
      ...state,
      [threadId]: {
        channelId,
        threadId,
        workflow,
        status: "running",
        stages,
        input,
        steps: [],
        done,
        pending: { messages: {}, sessions: {} },
      },
    };
  }
  if (ThreadStageStarted.is(entry)) {
    const { threadId, workflow, stage, stepId, bot } = entry.payload;
    return updateRun(state, threadId, (run) => {
      const { [stepId]: prompt, ...messages } = run.pending.messages;
      const { [bot ?? ""]: runId, ...sessions } = run.pending.sessions;
      return {
        ...run,
        pending: { messages, sessions },
        steps: [
          ...run.steps,
          {
            stepId,
            workflow,
            stage,
            status: "running",
            startedAt: at,
            ...(bot === undefined ? {} : { bot }),
            ...(prompt === undefined ? {} : { prompt }),
            ...(bot === undefined || runId === undefined ? {} : { runId }),
            lines: [],
          },
        ],
      };
    });
  }
  if (ThreadStageEnded.is(entry)) {
    const { threadId, stepId, status, reason, messageId, stopped } =
      entry.payload;
    return updateRun(state, threadId, (run) => {
      const { [messageId ?? ""]: message, ...messages } = run.pending.messages;
      const ended = updateStep(
        { ...run, pending: { ...run.pending, messages } },
        stepId,
        (step) => ({
          ...step,
          status,
          endedAt: at,
          ...(reason === undefined ? {} : { output: reason }),
          ...(messageId === undefined ? {} : { messageId }),
          ...(message === undefined ? {} : { message }),
          ...(stopped === undefined ? {} : { stopped }),
        }),
      );
      return status === "succeeded" ? withDone(ended, stepId) : ended;
    });
  }
  if (ThreadWorkflowEnded.is(entry)) {
    const { threadId, status, stopped } = entry.payload;
    return updateRun(state, threadId, (run) => ({
      ...run,
      status,
      ...(stopped === undefined ? {} : { stopped }),
    }));
  }
  if (ChannelSystemMessagePosted.is(entry)) {
    const { threadId, messageId, content, mentions, data } = entry.payload;
    const message = ThreadStageMessage.safeParse(data);
    if (!message.success || message.data.stepId !== undefined) {
      return state;
    }
    return updatePending(state, threadId, ({ messages, sessions }) => ({
      messages: { ...messages, [messageId]: content },
      sessions: Object.fromEntries(
        Object.entries(sessions).filter(([bot]) => !mentions.includes(bot)),
      ),
    }));
  }
  if (ChannelMessageSent.is(entry)) {
    const { threadId, messageId, content, done } = entry.payload;
    return done
      ? updatePending(state, threadId, (pending) => ({
          ...pending,
          messages: { ...pending.messages, [messageId]: content },
        }))
      : state;
  }
  if (RunStarted.is(entry)) {
    const { runId, runType, tags } = entry.payload;
    const { stepId, threadId, bot } = tags;
    if (typeof stepId === "string") {
      return updateStepOf(state, stepId, (step) => ({ ...step, runId }));
    }
    if (runType !== BOT_SESSION_RUN_TYPE || typeof threadId !== "string") {
      return state;
    }
    const step = runningStep(state, threadId);
    if (step !== undefined && step.bot === bot) {
      return updateRun(state, threadId, (run) =>
        updateStep(run, step.stepId, (each) => ({ ...each, runId })),
      );
    }
    return typeof bot === "string"
      ? updatePending(state, threadId, (pending) => ({
          ...pending,
          sessions: { ...pending.sessions, [bot]: runId },
        }))
      : state;
  }
  if (ExecuteCliCommand.is(entry)) {
    const { stepId } = entry.payload.tags ?? {};
    const line = startedStepLine(entry);
    return typeof stepId === "string" && line !== undefined
      ? updateStepOf(state, stepId, (step) => ({
          ...step,
          lines: [...step.lines, line],
        }))
      : state;
  }
  if (lineEnds.has(entry.type)) {
    return endLine(state, entry);
  }
  return state;
}

/** The thread's workflow run, the latest one started there. */
export const threadWorkflowOf = (
  state: ThreadWorkflows,
  threadId: string | undefined,
): ThreadWorkflowRun | undefined =>
  threadId === undefined ? undefined : state[threadId];

export const currentThreadStep = (
  run: ThreadWorkflowRun | undefined,
): ThreadStep | undefined => run?.steps.at(-1);

/** The run whose current step is `stepId`, while that step runs. */
export const threadWorkflowAtStep = (
  state: ThreadWorkflows,
  stepId: string,
): ThreadWorkflowRun | undefined =>
  Object.values(state).find((run) => {
    const step = currentThreadStep(run);
    return step?.stepId === stepId && step.status === "running";
  });

export const threadWorkflowOfSession = (
  state: ThreadWorkflows,
  runId: string,
): ThreadWorkflowRun | undefined =>
  Object.values(state).find((run) => {
    if (run.status !== "running") {
      return false;
    }
    const step = currentThreadStep(run);
    if (step?.status === "running") {
      return step.bot !== undefined && step.runId === runId;
    }
    const bot = run.stages[run.steps.length]?.bot;
    return bot !== undefined && run.pending.sessions[bot] === runId;
  });

export const threadWorkflowProjection = projection(threadWorkflowEntries, {
  initial: (): ThreadWorkflows => ({}),
  reduce: foldThreadWorkflows,
});

function runningStep(
  state: ThreadWorkflows,
  threadId: string,
): ThreadStep | undefined {
  const run = state[threadId];
  const step = currentThreadStep(run);
  return run?.status === "running" && step?.status === "running"
    ? step
    : undefined;
}

function withDone(run: ThreadWorkflowRun, stepId: string): ThreadWorkflowRun {
  const step = run.steps.find((each) => each.stepId === stepId);
  if (step === undefined || run.done.includes(step.workflow)) {
    return run;
  }
  const at = run.stages.findIndex(
    ({ workflow, stage }) => workflow === step.workflow && stage === step.stage,
  );
  const later = run.stages
    .slice(at + 1)
    .some(({ workflow }) => workflow === step.workflow);
  return at === -1 || later
    ? run
    : { ...run, done: [...run.done, step.workflow] };
}

function endLine(state: ThreadWorkflows, outcome: Envelope): ThreadWorkflows {
  for (const run of Object.values(state)) {
    for (const { stepId, lines } of run.steps) {
      const ended = lines.map((line) => endedStepLine(line, outcome));
      if (ended.some((line, at) => line !== lines[at])) {
        return updateRun(state, run.threadId, (each) =>
          updateStep(each, stepId, (step) => ({ ...step, lines: ended })),
        );
      }
    }
  }
  return state;
}

function updateRun(
  state: ThreadWorkflows,
  threadId: string,
  change: (run: ThreadWorkflowRun) => ThreadWorkflowRun,
): ThreadWorkflows {
  const run = state[threadId];
  return run === undefined ? state : { ...state, [threadId]: change(run) };
}

function updatePending(
  state: ThreadWorkflows,
  threadId: string | undefined,
  change: (
    pending: ThreadWorkflowRun["pending"],
  ) => ThreadWorkflowRun["pending"],
): ThreadWorkflows {
  const run = threadId === undefined ? undefined : state[threadId];
  return run?.status === "running"
    ? updateRun(state, run.threadId, (each) => ({
        ...each,
        pending: change(each.pending),
      }))
    : state;
}

function updateStep(
  run: ThreadWorkflowRun,
  stepId: string,
  change: (step: ThreadStep) => ThreadStep,
): ThreadWorkflowRun {
  return {
    ...run,
    steps: run.steps.map((step) =>
      step.stepId === stepId ? change(step) : step,
    ),
  };
}

function updateStepOf(
  state: ThreadWorkflows,
  stepId: string,
  change: (step: ThreadStep) => ThreadStep,
): ThreadWorkflows {
  const run = Object.values(state).find(({ steps }) =>
    steps.some((step) => step.stepId === stepId),
  );
  return run === undefined
    ? state
    : updateRun(state, run.threadId, (each) =>
        updateStep(each, stepId, change),
      );
}
