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
  RunSucceeded,
  StageEnded,
  StageMessage,
  StageStarted,
  WorkflowEnded,
  WorkflowStarted,
  type PlannedStage,
} from "../../system/events/stelis-events.js";

export interface WorkflowStep {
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
  /** The bot's session ended without finishing the stage, so it waits for a reply. */
  waiting?: true;
  stopped?: true;
  lines: StepLine[];
}

/** Where a workflow runs: a thread of a channel, or the channel itself. */
export interface WorkflowPlace {
  channelId: string;
  threadId?: string | undefined;
}

export interface WorkflowSlot {
  channelId?: string | undefined;
  threadId?: string | undefined;
  workflow: string;
}

export interface WorkflowRun {
  workflowRunId: string;
  channelId?: string;
  threadId?: string;
  workflow: string;
  status: "running" | "succeeded" | "failed";
  stopped?: true;
  stages: PlannedStage[];
  input: Record<string, unknown>;
  steps: WorkflowStep[];
  /** The nested workflows whose latest run in this place, or outside channels, succeeded. */
  done: string[];
  /** Messages by id and bot sessions by bot that a stage event names, which can come before it. */
  pending: {
    messages: Record<string, string>;
    sessions: Record<string, string>;
    /** The pending sessions that already ended. */
    ended: string[];
  };
}

/** By workflow run id: the latest run in each channel and thread, and of each workflow run without a channel. */
export type WorkflowRuns = Readonly<Record<string, WorkflowRun>>;

/** What a projection reads to fold workflow runs. */
export const workflowEntries = [
  WorkflowStarted,
  StageStarted,
  StageEnded,
  WorkflowEnded,
  ChannelSystemMessagePosted,
  ChannelMessageSent,
  RunStarted,
  RunSucceeded,
  ...stepLineEntries,
] as const;

const lineEnds = new Set<string>([
  CommandHandled.name,
  CommandFailed.name,
  CommandRejected.name,
]);

export function foldWorkflows(
  state: WorkflowRuns,
  entry: Envelope,
): WorkflowRuns {
  const at = entry.timestamp.toISOString();
  if (WorkflowStarted.is(entry)) {
    const { workflowRunId, channelId, threadId, workflow, stages, input } =
      entry.payload;
    const previous = latestRun(state, entry.payload);
    const rerun = new Set(stages.map((stage) => stage.workflow));
    const done = (previous?.done ?? []).filter((id) => !rerun.has(id));
    return {
      ...without(state, previous),
      [workflowRunId]: {
        workflowRunId,
        ...(channelId === undefined ? {} : { channelId }),
        ...(threadId === undefined ? {} : { threadId }),
        workflow,
        status: "running",
        stages,
        input,
        steps: [],
        done,
        pending: { messages: {}, sessions: {}, ended: [] },
      },
    };
  }
  if (StageStarted.is(entry)) {
    const { workflowRunId, workflow, stage, stepId, bot } = entry.payload;
    return updateRun(state, workflowRunId, (run) => {
      const { [stepId]: prompt, ...messages } = run.pending.messages;
      const { [bot ?? ""]: runId, ...sessions } = run.pending.sessions;
      const { ended } = run.pending;
      const left = Object.values(sessions);
      return {
        ...run,
        pending: {
          messages,
          sessions,
          ended: ended.filter((each) => left.includes(each)),
        },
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
            ...(runId !== undefined && ended.includes(runId)
              ? { waiting: true as const }
              : {}),
            lines: [],
          },
        ],
      };
    });
  }
  if (StageEnded.is(entry)) {
    const { workflowRunId, stepId, status, reason, messageId, stopped } =
      entry.payload;
    return updateRun(state, workflowRunId, (run) => {
      const { [messageId ?? ""]: message, ...messages } = run.pending.messages;
      const ended = updateStep(
        { ...run, pending: { ...run.pending, messages } },
        stepId,
        ({ waiting: _, ...step }) => ({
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
  if (WorkflowEnded.is(entry)) {
    const { workflowRunId, status, stopped } = entry.payload;
    return updateRun(state, workflowRunId, (run) => ({
      ...run,
      status,
      ...(stopped === undefined ? {} : { stopped }),
    }));
  }
  if (ChannelSystemMessagePosted.is(entry)) {
    const { messageId, content, mentions, data } = entry.payload;
    const message = StageMessage.safeParse(data);
    if (!message.success || message.data.stepId !== undefined) {
      return state;
    }
    return updatePending(
      state,
      entry.payload,
      ({ messages, sessions, ended }) => {
        const left = Object.entries(sessions).filter(
          ([bot]) => !mentions.includes(bot),
        );
        return {
          messages: { ...messages, [messageId]: content },
          sessions: Object.fromEntries(left),
          ended: ended.filter((runId) =>
            left.some(([, each]) => each === runId),
          ),
        };
      },
    );
  }
  if (ChannelMessageSent.is(entry)) {
    const { messageId, content, done } = entry.payload;
    return done
      ? updatePending(state, entry.payload, (pending) => ({
          ...pending,
          messages: { ...pending.messages, [messageId]: content },
        }))
      : state;
  }
  if (RunStarted.is(entry)) {
    const { runId, runType, tags } = entry.payload;
    const { stepId, channelId, threadId, bot } = tags;
    if (typeof stepId === "string") {
      return updateStepOf(state, stepId, (step) => ({ ...step, runId }));
    }
    if (runType !== BOT_SESSION_RUN_TYPE || typeof channelId !== "string") {
      return state;
    }
    const place = {
      channelId,
      threadId: typeof threadId === "string" ? threadId : undefined,
    };
    const run = workflowIn(state, place);
    const step = currentStep(run);
    if (
      run?.status === "running" &&
      step?.status === "running" &&
      step.bot === bot
    ) {
      return updateRun(state, run.workflowRunId, (each) =>
        updateStep(each, step.stepId, ({ waiting: _, ...current }) => ({
          ...current,
          runId,
        })),
      );
    }
    return typeof bot === "string"
      ? updatePending(state, place, (pending) => ({
          ...pending,
          sessions: { ...pending.sessions, [bot]: runId },
        }))
      : state;
  }
  if (RunSucceeded.is(entry)) {
    const { runId } = entry.payload;
    const run = workflowOfSession(state, runId);
    const step = currentStep(run);
    if (run === undefined) {
      return state;
    }
    return updateRun(state, run.workflowRunId, (each) =>
      step?.status === "running"
        ? updateStep(each, step.stepId, (current) => ({
            ...current,
            waiting: true,
          }))
        : {
            ...each,
            pending: { ...each.pending, ended: [...each.pending.ended, runId] },
          },
    );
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

/** The latest workflow run started in the place. */
export const workflowIn = (
  state: WorkflowRuns,
  place: WorkflowPlace | undefined,
): WorkflowRun | undefined =>
  place === undefined
    ? undefined
    : Object.values(state).find(
        (run) =>
          run.channelId === place.channelId && run.threadId === place.threadId,
      );

export const latestRun = (
  state: WorkflowRuns,
  slot: WorkflowSlot,
): WorkflowRun | undefined =>
  slot.channelId === undefined
    ? Object.values(state).find(
        (run) => run.channelId === undefined && run.workflow === slot.workflow,
      )
    : workflowIn(state, { channelId: slot.channelId, threadId: slot.threadId });

export const stageLabel = (stage: string): string =>
  stage.replace(
    /([a-z])([A-Z])/g,
    (_, end: string, start: string) => `${end} ${start.toLowerCase()}`,
  );

export const currentStep = (
  run: WorkflowRun | undefined,
): WorkflowStep | undefined => run?.steps.at(-1);

/** The run whose current step is `stepId`, while that step runs. */
export const workflowAtStep = (
  state: WorkflowRuns,
  stepId: string,
): WorkflowRun | undefined =>
  Object.values(state).find((run) => {
    const step = currentStep(run);
    return step?.stepId === stepId && step.status === "running";
  });

export const workflowOfSession = (
  state: WorkflowRuns,
  runId: string,
): WorkflowRun | undefined =>
  Object.values(state).find((run) => {
    if (run.status !== "running") {
      return false;
    }
    const step = currentStep(run);
    if (step?.status === "running") {
      return step.bot !== undefined && step.runId === runId;
    }
    const bot = run.stages[run.steps.length]?.bot;
    return bot !== undefined && run.pending.sessions[bot] === runId;
  });

export const workflowProjection = projection(workflowEntries, {
  initial: (): WorkflowRuns => ({}),
  reduce: foldWorkflows,
});

function without(
  state: WorkflowRuns,
  run: WorkflowRun | undefined,
): WorkflowRuns {
  if (run === undefined) {
    return state;
  }
  const { [run.workflowRunId]: _, ...rest } = state;
  return rest;
}

function withDone(run: WorkflowRun, stepId: string): WorkflowRun {
  const step = run.steps.find((each) => each.stepId === stepId);
  if (step === undefined || run.done.includes(step.workflow)) {
    return run;
  }
  const at = run.stages.findIndex(
    ({ workflow, stage }) => workflow === step.workflow && stage === step.stage,
  );
  const later = run.stages
    .slice(at + 1)
    .some(
      ({ workflow }) =>
        workflow === step.workflow || step.workflow === run.workflow,
    );
  return at === -1 || later
    ? run
    : { ...run, done: [...run.done, step.workflow] };
}

function endLine(state: WorkflowRuns, outcome: Envelope): WorkflowRuns {
  for (const run of Object.values(state)) {
    for (const { stepId, lines } of run.steps) {
      const ended = lines.map((line) => endedStepLine(line, outcome));
      if (ended.some((line, at) => line !== lines[at])) {
        return updateRun(state, run.workflowRunId, (each) =>
          updateStep(each, stepId, (step) => ({ ...step, lines: ended })),
        );
      }
    }
  }
  return state;
}

function updateRun(
  state: WorkflowRuns,
  workflowRunId: string,
  change: (run: WorkflowRun) => WorkflowRun,
): WorkflowRuns {
  const run = state[workflowRunId];
  return run === undefined ? state : { ...state, [workflowRunId]: change(run) };
}

function updatePending(
  state: WorkflowRuns,
  place: WorkflowPlace,
  change: (pending: WorkflowRun["pending"]) => WorkflowRun["pending"],
): WorkflowRuns {
  const run = workflowIn(state, place);
  return run?.status === "running"
    ? updateRun(state, run.workflowRunId, (each) => ({
        ...each,
        pending: change(each.pending),
      }))
    : state;
}

function updateStep(
  run: WorkflowRun,
  stepId: string,
  change: (step: WorkflowStep) => WorkflowStep,
): WorkflowRun {
  return {
    ...run,
    steps: run.steps.map((step) =>
      step.stepId === stepId ? change(step) : step,
    ),
  };
}

function updateStepOf(
  state: WorkflowRuns,
  stepId: string,
  change: (step: WorkflowStep) => WorkflowStep,
): WorkflowRuns {
  const run = Object.values(state).find(({ steps }) =>
    steps.some((step) => step.stepId === stepId),
  );
  return run === undefined
    ? state
    : updateRun(state, run.workflowRunId, (each) =>
        updateStep(each, stepId, change),
      );
}
