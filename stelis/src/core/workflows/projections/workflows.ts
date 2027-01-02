import type { Envelope } from "../../eventsourcing/definitions/event.js";
import { projection } from "../../eventsourcing/definitions/projection.js";
import {
  endedStepLine,
  startedStepLine,
  stepLineEntries,
  type StepLine,
} from "../../runs/projections/step-line.js";
import { sessionTagOf } from "../../sessions/definitions/session.js";
import {
  ExecuteCliCommand,
  FinishStage,
  RunAgentSession,
  SendBotReply,
  WorkInThread,
} from "../../system/commands/stelis-commands.js";
import {
  CommandFailed,
  CommandHandled,
  CommandRejected,
  RunFailed,
  RunStarted,
  RunSucceeded,
  SessionTurnEnded,
  SessionTurnStarted,
  StageAnswered,
  StageEnded,
  StageStarted,
  WorkflowEnded,
  WorkflowStarted,
  type PlannedPart,
  type PlannedStage,
} from "../../system/events/stelis-events.js";

export interface WorkflowStep {
  stepId: string;
  part: string;
  stage: string;
  status: "running" | "succeeded" | "failed";
  startedAt: string;
  endedAt?: string;
  /** The name of the stage's command. */
  command: string;
  /** The command that works on the step now: the stage's own, or the one an answer sent. */
  commandId: string;
  /** What the stage said it did when it finished. */
  message?: string;
  /** Why a stage failed. */
  output?: string;
  /** The bot that works on the stage in a thread, whose channel id is the step's. */
  bot?: string;
  /** The stage's latest run: a step of its command, its stage session, or its bot's session in the thread. */
  runId?: string;
  /** What the session said last when it ended its turn without finishing the stage. */
  question?: string;
  /** The session ended a turn without finishing the stage, so it waits for a reply. */
  waiting?: true;
  /** Why the bot's session in the thread ended with nothing for the user to answer. */
  trouble?: string;
  /** The app stopped while the bot was at work in the thread. */
  interrupted?: true;
  /** The stage session finished the stage, which ends once its command does. */
  finishing?: true;
  stopped?: true;
  /** The run went on without the stage. */
  skipped?: true;
  lines: StepLine[];
}

/** What a stage that is done said, for the stages after it. */
export interface StageReport {
  part: string;
  stage: string;
  message?: string;
  skipped?: true;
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
  endedAt?: string;
  status: "running" | "succeeded" | "failed";
  stopped?: true;
  /** The parts the run plans stages of, each with the parts that are done before it starts. */
  parts: PlannedPart[];
  stages: PlannedStage[];
  input: Record<string, unknown>;
  /** The directory the run's stage sessions work in. */
  cwd?: string;
  /** The bot told about a stage that fails or whose session asks something. */
  supervisor?: string;
  steps: WorkflowStep[];
  /** The parts whose stages have all succeeded for this key. */
  done: string[];
  /** By part, the stages that have succeeded for this key. */
  succeeded: Record<string, string[]>;
  /** By part, what each of those stages said when it was done. */
  reports: Record<string, StageReport[]>;
  /** By part, the conversation its stage sessions for this key work in, and that conversation's latest run. */
  sessions: Record<string, { id: string; runId: string }>;
}

/** By workflow run id: the latest run of each workflow for each key. */
export type WorkflowRuns = Readonly<Record<string, WorkflowRun>>;

export type StageProgress = Omit<
  WorkflowStep,
  | "runId"
  | "question"
  | "waiting"
  | "trouble"
  | "interrupted"
  | "finishing"
  | "lines"
>;

/** What a slot's stream holds of its latest run. */
export interface WorkflowProgress extends Omit<
  WorkflowRun,
  "steps" | "sessions"
> {
  steps: StageProgress[];
}

export const workflowLifecycle = [
  WorkflowStarted,
  StageStarted,
  StageAnswered,
  StageEnded,
  WorkflowEnded,
] as const;

/** What a projection reads to fold workflow runs. */
export const workflowEntries = [
  ...workflowLifecycle,
  RunStarted,
  SessionTurnStarted,
  SessionTurnEnded,
  FinishStage,
  SendBotReply,
  RunSucceeded,
  RunFailed,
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
    const { workflowRunId, key, title, workflow, parts, stages, input } =
      entry.payload;
    const { cwd, supervisor } = entry.payload;
    const previous = latestRun(state, entry.payload);
    const planned = (part: string, stage?: string) =>
      stages.some(
        (each) =>
          each.part === part && (stage === undefined || each.stage === stage),
      );
    const done = (previous?.done ?? []).filter((id) => !planned(id));
    const succeeded = Object.fromEntries(
      Object.entries(previous?.succeeded ?? {}).map(([part, names]) => [
        part,
        names.filter((name) => !planned(part, name)),
      ]),
    );
    const reports = Object.fromEntries(
      Object.entries(previous?.reports ?? {}).map(([part, said]) => [
        part,
        said.filter(({ stage }) => !planned(part, stage)),
      ]),
    );
    return {
      ...without(state, previous),
      [workflowRunId]: {
        workflowRunId,
        key,
        title,
        workflow,
        startedAt: at,
        status: "running",
        parts,
        stages,
        input,
        ...(cwd === undefined ? {} : { cwd }),
        ...(supervisor === undefined ? {} : { supervisor }),
        steps: [],
        done,
        succeeded,
        reports,
        sessions: previous?.sessions ?? {},
      },
    };
  }
  if (StageStarted.is(entry)) {
    const { workflowRunId, part, stage, stepId, command, bot } = entry.payload;
    return updateRun(state, workflowRunId, (run) => ({
      ...run,
      steps: [
        ...run.steps,
        {
          stepId,
          part,
          stage,
          status: "running",
          startedAt: at,
          command,
          commandId: stepId,
          ...(bot === undefined ? {} : { bot }),
          lines: [],
        },
      ],
    }));
  }
  if (StageAnswered.is(entry)) {
    const { workflowRunId, stepId, commandId } = entry.payload;
    return updateRun(state, workflowRunId, (run) =>
      updateStep(run, stepId, (step) => ({ ...working(step), commandId })),
    );
  }
  if (StageEnded.is(entry)) {
    const { workflowRunId, stepId, status, reason, message } = entry.payload;
    const { stopped, skipped } = entry.payload;
    return updateRun(state, workflowRunId, (run) => {
      const ended = updateStep(
        run,
        stepId,
        ({
          waiting: _,
          finishing: __,
          trouble: ___,
          interrupted: ____,
          ...step
        }) => ({
          ...step,
          status,
          endedAt: at,
          ...(reason === undefined ? {} : { output: reason }),
          ...(message === undefined ? {} : { message }),
          ...(stopped === undefined ? {} : { stopped }),
          ...(skipped === undefined ? {} : { skipped }),
        }),
      );
      return status === "succeeded" ? withSucceeded(ended, stepId) : ended;
    });
  }
  if (WorkflowEnded.is(entry)) {
    const { workflowRunId, status, stopped } = entry.payload;
    return updateRun(state, workflowRunId, (run) => ({
      ...run,
      status,
      endedAt: at,
      ...(stopped === undefined ? {} : { stopped }),
    }));
  }
  if (RunStarted.is(entry)) {
    const { runId, tags } = entry.payload;
    const { stepId, commandId } = tags;
    const ran = (step: WorkflowStep) =>
      isThreadStage(step.command)
        ? worksOn(step, tags)
        : step.stepId === stepId || step.commandId === commandId;
    const run = Object.values(state).find(({ steps }) => steps.some(ran));
    const step = run?.steps.find(ran);
    if (run === undefined || step === undefined) {
      return state;
    }
    const sessionId = sessionTagOf(tags)?.id;
    return updateRun(state, run.workflowRunId, (each) => ({
      ...updateStep(each, step.stepId, (found) => ({
        ...(isThreadStage(found.command) ? working(found) : found),
        runId,
      })),
      ...(isSessionStage(step.command) && sessionId !== undefined
        ? {
            sessions: {
              ...each.sessions,
              [step.part]: { id: sessionId, runId },
            },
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
  if (SendBotReply.is(entry)) {
    const { runId, content, notice, done, channelId } = entry.payload;
    return notice === undefined
      ? updateThreadStep(state, runId, (step) => {
          if (step.stepId !== channelId) {
            return step;
          }
          return done
            ? { ...step, finishing: true }
            : { ...step, question: content };
        })
      : state;
  }
  if (RunSucceeded.is(entry) || RunFailed.is(entry)) {
    const { runId, data } = entry.payload;
    return updateThreadStep(state, runId, (step) =>
      step.finishing
        ? step
        : { ...step, ...sessionEnd(step, RunFailed.is(entry), data) },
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

const working = ({
  waiting: _,
  question: __,
  trouble: ___,
  interrupted: ____,
  ...step
}: WorkflowStep): WorkflowStep => step;

const worksOn = (
  { stepId, bot, status }: WorkflowStep,
  tags: Readonly<Record<string, unknown>>,
): boolean =>
  status === "running" && tags["channelId"] === stepId && tags["bot"] === bot;

function sessionEnd(
  { question }: WorkflowStep,
  failed: boolean,
  data: Readonly<Record<string, unknown>>,
): Pick<WorkflowStep, "waiting" | "trouble" | "interrupted"> {
  if (data["interrupted"] === true) {
    return { interrupted: true };
  }
  if (data["stopped"] === true || (!failed && question !== undefined)) {
    return { waiting: true };
  }
  const { reason, exitCode } = data;
  if (typeof reason === "string") {
    return { waiting: true, trouble: reason };
  }
  return {
    waiting: true,
    trouble: failed
      ? `The session ended with exit code ${String(exitCode)}.`
      : "The session ended without a message.",
  };
}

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

/** What the run needs someone for: every question a stage session waits on, or the stage that failed. */
export function attentionOf(run: WorkflowRun | undefined): WorkflowAttention[] {
  if (run?.status === "running") {
    return runningSteps(run).flatMap(
      ({ waiting, stepId, question, trouble }) => {
        const message = trouble ?? question;
        return waiting
          ? [
              {
                kind: "question" as const,
                stepId,
                ...(message === undefined ? {} : { message }),
              },
            ]
          : [];
      },
    );
  }
  const failed = run?.status === "failed" ? failedStep(run) : undefined;
  return failed === undefined || run?.stopped
    ? []
    : [{ kind: "failed", stepId: failed.stepId }];
}

export const isSessionStage = (command: string): boolean =>
  command === RunAgentSession.name;

export const isThreadStage = (command: string): boolean =>
  command === WorkInThread.name;

export function stepOfThread(
  state: WorkflowRuns,
  channelId: string,
): { run: WorkflowRun; step: WorkflowStep } | undefined {
  for (const run of Object.values(state)) {
    const step =
      run.status === "running"
        ? runningSteps(run).find(
            (each) => each.stepId === channelId && isThreadStage(each.command),
          )
        : undefined;
    if (step !== undefined) {
      return { run, step };
    }
  }
  return undefined;
}

export const stageLabel = (stage: string): string =>
  stage.replace(
    /([a-z])([A-Z])/g,
    (_, end: string, start: string) => `${end} ${start.toLowerCase()}`,
  );

export const runningSteps = (run: WorkflowRun | undefined): WorkflowStep[] =>
  run?.steps.filter(({ status }) => status === "running") ?? [];

export const lastStep = (
  run: WorkflowRun | undefined,
): WorkflowStep | undefined => run?.steps.at(-1);

/** The step whose stage failed, apart from the steps that were stopped with it. */
export const failedStep = (
  run: WorkflowRun | undefined,
): WorkflowStep | undefined =>
  run?.steps.find(({ status, stopped }) => status === "failed" && !stopped);

/** The step a new run for the key starts from: the one that failed, or else the first one that was stopped or still runs. */
export const resumedStep = (
  run: WorkflowRun | undefined,
): WorkflowStep | undefined =>
  failedStep(run) ??
  run?.steps.find(({ status, stopped }) => stopped || status === "running");

/** The run with a running step that `commandId` works on. */
export const workflowAtStep = (
  state: WorkflowRuns,
  commandId: string,
): WorkflowRun | undefined =>
  Object.values(state).find((run) =>
    runningSteps(run).some((step) => step.commandId === commandId),
  );

export const isStageRun = (state: WorkflowRuns, runId: string): boolean =>
  Object.values(state).some(({ steps }) =>
    steps.some((step) => step.runId === runId),
  );

export const workflowOfRun = (
  state: WorkflowRuns,
  runId: string,
): WorkflowRun | undefined =>
  Object.values(state).find(
    (run) =>
      run.status === "running" &&
      runningSteps(run).some((step) => step.runId === runId),
  );

export const workflowProjection = projection(workflowEntries, {
  initial: (): WorkflowRuns => ({}),
  reduce: foldWorkflows,
});

/** Read with the `streamId` of one slot's `workflowStream`. */
export const workflowProgress = projection(workflowLifecycle, {
  initial: (): { run?: WorkflowProgress } => ({}),
  reduce: ({ run }, entry) => {
    const runs =
      run === undefined ? {} : { [run.workflowRunId]: run as WorkflowRun };
    const [latest] = Object.values(foldWorkflows(runs, entry));
    return latest === undefined ? {} : { run: latest };
  },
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

function withSucceeded(run: WorkflowRun, stepId: string): WorkflowRun {
  const step = run.steps.find((each) => each.stepId === stepId);
  if (step === undefined) {
    return run;
  }
  const { part, stage, message, skipped } = step;
  const names = [...new Set([...(run.succeeded[part] ?? []), stage])];
  const done = run.stages.every(
    (each) => each.part !== part || names.includes(each.stage),
  );
  return {
    ...run,
    succeeded: { ...run.succeeded, [part]: names },
    reports: {
      ...run.reports,
      [part]: [
        ...(run.reports[part] ?? []).filter((each) => each.stage !== stage),
        {
          part,
          stage,
          ...(message === undefined ? {} : { message }),
          ...(skipped === undefined ? {} : { skipped }),
        },
      ],
    },
    done: done && !run.done.includes(part) ? [...run.done, part] : run.done,
  };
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

function updateThreadStep(
  state: WorkflowRuns,
  runId: string,
  change: (step: WorkflowStep) => WorkflowStep,
): WorkflowRuns {
  const run = workflowOfRun(state, runId);
  const step = runningSteps(run).find((each) => each.runId === runId);
  return run === undefined || step === undefined || !isThreadStage(step.command)
    ? state
    : updateRun(state, run.workflowRunId, (each) =>
        updateStep(each, step.stepId, change),
      );
}

function updateSession(
  state: WorkflowRuns,
  runId: string,
  change: (step: WorkflowStep) => WorkflowStep,
): WorkflowRuns {
  const run = workflowOfRun(state, runId);
  const step = runningSteps(run).find((each) => each.runId === runId);
  return run === undefined ||
    step === undefined ||
    !isSessionStage(step.command)
    ? state
    : updateRun(state, run.workflowRunId, (each) =>
        updateStep(each, step.stepId, change),
      );
}
