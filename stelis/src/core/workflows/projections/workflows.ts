import type { Envelope } from "../../eventsourcing/definitions/event.js";
import { projection } from "../../eventsourcing/definitions/projection.js";
import {
  endedStepLine,
  startedStepLine,
  stepLineEntries,
  type StepLine,
} from "../../runs/projections/step-line.js";
import { sessionTagOf } from "../../sessions/definitions/session-type.js";
import {
  ExecuteCliCommand,
  FinishStage,
} from "../../system/commands/stelis-commands.js";
import {
  CommandFailed,
  CommandHandled,
  CommandRejected,
  RunStarted,
  SessionTurnEnded,
  SessionTurnStarted,
  StageAnswered,
  StageEnded,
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
  /** What the bot said it did when it finished its stage. */
  message?: string;
  /** Why a stage failed. */
  output?: string;
  /** The stage's latest run: a step of its command, or its bot's session. */
  runId?: string;
  /** What the bot's session said when its turn ended without finishing the stage. */
  question?: string;
  /** The bot's session ended a turn without finishing the stage, so it waits for a reply. */
  waiting?: true;
  /** The bot's session finished the stage, which ends once its command does. */
  finishing?: true;
  stopped?: true;
  lines: StepLine[];
}

/** What a workflow runs for: one key has one run at a time. */
export interface WorkflowSlot {
  workflow: string;
  key: string;
}

export interface WorkflowRun {
  workflowRunId: string;
  key: string;
  title: string;
  workflow: string;
  startedAt: string;
  status: "running" | "succeeded" | "failed";
  stopped?: true;
  stages: PlannedStage[];
  input: Record<string, unknown>;
  /** The directory the run's bot stages work in. */
  cwd?: string;
  /** The bot told about a stage that fails or whose session asks something. */
  supervisor?: string;
  steps: WorkflowStep[];
  /** The nested workflows whose latest run for this key succeeded. */
  done: string[];
  /** By bot, the agent session its stages for this key work in, and that session's latest run. */
  sessions: Record<string, { id: string; runId: string }>;
}

/** By workflow run id: the latest run of each workflow for each key. */
export type WorkflowRuns = Readonly<Record<string, WorkflowRun>>;

/** What a projection reads to fold workflow runs. */
export const workflowEntries = [
  WorkflowStarted,
  StageStarted,
  StageAnswered,
  StageEnded,
  WorkflowEnded,
  RunStarted,
  SessionTurnStarted,
  SessionTurnEnded,
  FinishStage,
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
    const { workflowRunId, key, title, workflow, stages, input } =
      entry.payload;
    const { cwd, supervisor } = entry.payload;
    const previous = latestRun(state, entry.payload);
    const rerun = new Set(stages.map((stage) => stage.workflow));
    const done = (previous?.done ?? []).filter((id) => !rerun.has(id));
    return {
      ...without(state, previous),
      [workflowRunId]: {
        workflowRunId,
        key,
        title,
        workflow,
        startedAt: at,
        status: "running",
        stages,
        input,
        ...(cwd === undefined ? {} : { cwd }),
        ...(supervisor === undefined ? {} : { supervisor }),
        steps: [],
        done,
        sessions: previous?.sessions ?? {},
      },
    };
  }
  if (StageStarted.is(entry)) {
    const { workflowRunId, workflow, stage, stepId, bot } = entry.payload;
    return updateRun(state, workflowRunId, (run) => ({
      ...run,
      steps: [
        ...run.steps,
        {
          stepId,
          workflow,
          stage,
          status: "running",
          startedAt: at,
          ...(bot === undefined ? {} : { bot }),
          lines: [],
        },
      ],
    }));
  }
  if (StageAnswered.is(entry)) {
    const { workflowRunId, stepId } = entry.payload;
    return updateRun(state, workflowRunId, (run) =>
      updateStep(run, stepId, working),
    );
  }
  if (StageEnded.is(entry)) {
    const { workflowRunId, stepId, status, reason, message, stopped } =
      entry.payload;
    return updateRun(state, workflowRunId, (run) => {
      const ended = updateStep(
        run,
        stepId,
        ({ waiting: _, finishing: __, ...step }) => ({
          ...step,
          status,
          endedAt: at,
          ...(reason === undefined ? {} : { output: reason }),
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
  if (RunStarted.is(entry)) {
    const { runId, tags } = entry.payload;
    const { stepId, bot } = tags;
    if (typeof stepId !== "string") {
      return state;
    }
    const sessionId = sessionTagOf(tags)?.id;
    const run = Object.values(state).find(({ steps }) =>
      steps.some((step) => step.stepId === stepId),
    );
    return run === undefined
      ? state
      : updateRun(state, run.workflowRunId, (each) => ({
          ...updateStep(each, stepId, (step) => ({ ...step, runId })),
          ...(typeof bot === "string" && sessionId !== undefined
            ? {
                sessions: { ...each.sessions, [bot]: { id: sessionId, runId } },
              }
            : {}),
        }));
  }
  if (SessionTurnStarted.is(entry)) {
    return updateSession(state, entry.payload.runId, working);
  }
  if (SessionTurnEnded.is(entry)) {
    const { runId, message } = entry.payload;
    return updateSession(state, runId, ({ question: _, ...step }) =>
      step.finishing
        ? step
        : {
            ...step,
            waiting: true,
            ...(message === undefined ? {} : { question: message }),
          },
    );
  }
  if (FinishStage.is(entry)) {
    return entry.runId === undefined
      ? state
      : updateSession(state, entry.runId, (step) => ({
          ...working(step),
          finishing: true,
        }));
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

const working = ({
  waiting: _,
  question: __,
  ...step
}: WorkflowStep): WorkflowStep => step;

export const latestRun = (
  state: WorkflowRuns,
  { workflow, key }: WorkflowSlot,
): WorkflowRun | undefined =>
  Object.values(state).find(
    (run) => run.workflow === workflow && run.key === key,
  );

export type WorkflowAttention =
  | { kind: "question"; stepId: string; message?: string }
  | { kind: "failed"; stepId: string };

/** What the run needs someone for: a question its bot's session waits on, or a stage that failed. */
export function attentionOf(
  run: WorkflowRun | undefined,
): WorkflowAttention | undefined {
  const step = currentStep(run);
  if (step === undefined) {
    return undefined;
  }
  if (run?.status === "running" && step.waiting) {
    return {
      kind: "question",
      stepId: step.stepId,
      ...(step.question === undefined ? {} : { message: step.question }),
    };
  }
  if (run?.status === "failed" && !run.stopped) {
    return { kind: "failed", stepId: step.stepId };
  }
  return undefined;
}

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

export const isStageRun = (state: WorkflowRuns, runId: string): boolean =>
  Object.values(state).some(({ steps }) =>
    steps.some((step) => step.runId === runId),
  );

export const workflowOfRun = (
  state: WorkflowRuns,
  runId: string,
): WorkflowRun | undefined =>
  Object.values(state).find((run) => {
    const step = currentStep(run);
    return (
      run.status === "running" &&
      step?.status === "running" &&
      step.runId === runId
    );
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

function updateSession(
  state: WorkflowRuns,
  runId: string,
  change: (step: WorkflowStep) => WorkflowStep,
): WorkflowRuns {
  const run = workflowOfRun(state, runId);
  const step = currentStep(run);
  return run === undefined || step?.bot === undefined
    ? state
    : updateRun(state, run.workflowRunId, (each) =>
        updateStep(each, step.stepId, change),
      );
}
