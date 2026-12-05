import {
  ChevronRightIcon,
  CircleCheckIcon,
  CircleDashedIcon,
  CircleXIcon,
  DotIcon,
  LoaderCircleIcon,
  MessageCircleQuestionMarkIcon,
  PauseIcon,
  PlayIcon,
  RotateCwIcon,
  WorkflowIcon,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { WORKFLOWS_SNAPSHOT } from "../core/bots/projections/chat-projection.js";
import {
  attentionOf,
  failedStep,
  lastStep,
  resumedStep,
  runningSteps,
  stageLabel,
  workflowProjection,
  type WorkflowRun,
  type WorkflowRuns,
  type WorkflowStep,
} from "../core/workflows/projections/workflows.js";
import type { WorkflowDescription } from "../core/system/events/stelis-events.js";
import {
  ListWorkflows,
  StartWorkflow,
  StopWorkflow,
} from "../core/system/commands/stelis-commands.js";
import { reason } from "../shared/reason.js";
import { foldFromSnapshot } from "./fold-from-snapshot.js";
import { useStelisClient } from "./provider.js";
import { ask, sendForResult } from "./system-requests.js";
import { Button } from "./ui/button.js";
import { cn } from "./ui/utils.js";

type Workflow = WorkflowDescription;

export interface WorkflowLabels {
  workflows: string;
  noWorkflows: string;
  pauseWorkflow: string;
  rerunWorkflow: string;
  workflowStages: string;
  workflowRunning: string;
  workflowWaiting: string;
  workflowDone: string;
  workflowFailed: string;
  workflowPending: string;
  workflowNotStarted: string;
  workflowPartsDone: string;
  workflowPartStopped: string;
  workflowPartFailed: string;
  needsYou: string;
  workflowRuns: string;
  noWorkflowRuns: string;
  oneWorkflowRun: string;
  workflowRunCount: string;
  workflowRunningCount: string;
  newWorkflowRun: string;
  openStepSession: string;
  stepNoticeSent: string;
  stepDetails: string;
  closeStepMessage: string;
  openWorkflowRun: string;
}

export const workflowLabels: WorkflowLabels = {
  workflows: "Workflows",
  noWorkflows: "No workflows.",
  pauseWorkflow: "Pause",
  rerunWorkflow: "Rerun",
  workflowStages: "Stages",
  workflowRunning: "Running",
  workflowWaiting: "Waiting for an answer",
  workflowDone: "Done",
  workflowFailed: "Failed",
  workflowPending: "Not run",
  workflowNotStarted: "Not started",
  workflowPartsDone: "{done} of {total} done",
  workflowPartStopped: "{name} paused",
  workflowPartFailed: "{name} failed",
  needsYou: "Needs you",
  workflowRuns: "Runs",
  noWorkflowRuns: "No runs yet",
  oneWorkflowRun: "1 run",
  workflowRunCount: "{count} runs",
  workflowRunningCount: "{count} running",
  newWorkflowRun: "Start a new run",
  openStepSession: "Open session",
  stepNoticeSent: "notified @{bot}",
  stepDetails: "Details",
  closeStepMessage: "Close",
  openWorkflowRun: "Open the run",
};

const none: WorkflowRuns = {};

export function useWorkflows(enabled: boolean): {
  runs: WorkflowRuns;
  catchingUp: boolean;
} {
  const client = useStelisClient();
  const [state, setState] = useState({ runs: none, catchingUp: true });
  useEffect(() => {
    if (!enabled) {
      return;
    }
    const fold = foldFromSnapshot(WORKFLOWS_SNAPSHOT, workflowProjection);
    return client.subscribe((stream) => {
      const runs = fold(stream);
      const { catchingUp } = stream;
      setState((previous) =>
        previous.runs === runs && previous.catchingUp === catchingUp
          ? previous
          : { runs, catchingUp },
      );
    });
  }, [client, enabled]);
  return enabled ? state : { runs: none, catchingUp: true };
}

const unlisted: readonly Workflow[] = [];

export function useWorkflowList(enabled: boolean): readonly Workflow[] {
  const client = useStelisClient();
  const [listed, setListed] = useState<{
    client: typeof client;
    workflows: readonly Workflow[];
  }>();
  useEffect(() => {
    if (!enabled) {
      return;
    }
    let current = true;
    void ask<{ workflows?: Workflow[] } | undefined>(
      client,
      ListWorkflows.create({}),
    ).then(
      (answer) => {
        if (current) {
          setListed({ client, workflows: answer?.workflows ?? [] });
        }
      },
      () => {},
    );
    return () => {
      current = false;
    };
  }, [client, enabled]);
  return enabled && listed?.client === client ? listed.workflows : unlisted;
}

export const ATTENTION_COLOR = "st:text-amber-600";

type State = "pending" | "running" | "waiting" | "done" | "failed";

const STATE: Record<State, [LucideIcon, string]> = {
  pending: [DotIcon, "st:text-muted-foreground/50"],
  running: [LoaderCircleIcon, "st:animate-spin st:text-primary"],
  waiting: [MessageCircleQuestionMarkIcon, ATTENTION_COLOR],
  done: [CircleCheckIcon, "st:text-emerald-600"],
  failed: [CircleXIcon, "st:text-destructive"],
};

function StateIcon({
  state,
  labels,
  small,
  hollow,
}: {
  state: State;
  labels: WorkflowLabels;
  small?: boolean;
  hollow?: boolean;
}) {
  const [Icon, color] = STATE[state];
  const Shown = hollow && state === "pending" ? CircleDashedIcon : Icon;
  const label = {
    pending: labels.workflowPending,
    running: labels.workflowRunning,
    waiting: labels.workflowWaiting,
    done: labels.workflowDone,
    failed: labels.workflowFailed,
  }[state];
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className="st:grid st:size-7 st:shrink-0 st:place-items-center"
    >
      <Shown
        aria-hidden="true"
        className={cn(small ? "st:size-3.5" : "st:size-4", color)}
      />
    </span>
  );
}

export const workflowTitle = (described: Pick<Workflow, "id" | "info">) =>
  typeof described.info?.["name"] === "string"
    ? described.info["name"]
    : described.id;

type Stage = Workflow["parts"][number]["stages"][number];

interface Part {
  id: string;
  name: string;
  stages: Stage[];
}

const partsOf = (workflow: Workflow): Part[] =>
  workflow.parts.map(({ id, info, stages }) => ({
    id,
    name: workflowTitle({ id, info }),
    stages,
  }));

const stepOf = (run: WorkflowRun, part: string, stage: string) =>
  run.steps.findLast((each) => each.part === part && each.stage === stage);

const stateOfStep = (step: WorkflowStep): State => {
  if (step.stopped) {
    return "pending";
  }
  if (step.status === "succeeded") {
    return "done";
  }
  return step.waiting ? "waiting" : step.status;
};

const partDone = (run: WorkflowRun, part: Part) => run.done.includes(part.id);

function partState(run: WorkflowRun, part: Part): State {
  if (failedStep(run)?.part === part.id) {
    return "failed";
  }
  if (partDone(run, part)) {
    return "done";
  }
  const running = runningSteps(run).filter((step) => step.part === part.id);
  if (running.length === 0 || run.status !== "running") {
    return "pending";
  }
  return running.some(({ waiting }) => waiting) ? "waiting" : "running";
}

function stageStates(run: WorkflowRun, part: Part): State[] {
  const planned = (stage: string) =>
    run.stages.some((each) => each.part === part.id && each.stage === stage);
  return part.stages.map(({ stage }) => {
    const step = stepOf(run, part.id, stage);
    if (step !== undefined) {
      return stateOfStep(step);
    }
    return planned(stage) ? "pending" : "done";
  });
}

function statusOf(
  run: WorkflowRun,
  parts: readonly Part[],
  labels: WorkflowLabels,
): { done: boolean; text: string } {
  const named = (step: { part: string } | undefined) =>
    parts.find(({ id }) => id === step?.part)?.name ??
    workflowTitle({ id: run.workflow, info: undefined });
  if (run.stopped) {
    const stopped = resumedStep(run) ?? lastStep(run);
    return {
      done: false,
      text: labels.workflowPartStopped.replace("{name}", () => named(stopped)),
    };
  }
  const failed = failedStep(run);
  if (failed !== undefined) {
    return {
      done: false,
      text: labels.workflowPartFailed.replace("{name}", () => named(failed)),
    };
  }
  const done = parts.filter((part) => partDone(run, part)).length;
  if (done === 0) {
    return { done: false, text: labels.workflowNotStarted };
  }
  if (done < parts.length) {
    return {
      done: false,
      text: labels.workflowPartsDone
        .replace("{done}", String(done))
        .replace("{total}", String(parts.length)),
    };
  }
  return { done: true, text: labels.workflowDone };
}

function useSend() {
  const client = useStelisClient();
  const [error, setError] = useState<string>();
  const send = async (pending: Parameters<typeof sendForResult>[1]) => {
    try {
      await sendForResult(client, pending);
      setError(undefined);
      return true;
    } catch (err) {
      setError(reason(err));
      return false;
    }
  };
  return [error, send] as const;
}

function useRunControls(
  workflow: Workflow,
  run: WorkflowRun,
  disabled: boolean,
) {
  const running = run.status === "running";
  const steps = runningSteps(run);
  const waiting =
    running && steps.length > 0 && steps.every((step) => step.waiting);
  const [error, send] = useSend();
  const { workflowRunId, key, title, input, cwd } = run;
  const resumed = resumedStep(run);
  const pause = () => send(StopWorkflow.create({ workflowRunId }));
  return {
    running,
    parts: partsOf(workflow),
    error,
    pausable: running && !waiting,
    rerunnable: waiting || run.status === "failed",
    rerunDisabled: disabled,
    pause: () => void pause(),
    rerun: async () => {
      if (running && !(await pause())) {
        return;
      }
      await send(
        StartWorkflow.create({
          workflow: workflow.id,
          key,
          title,
          input,
          ...(cwd === undefined ? {} : { cwd }),
          ...(resumed === undefined
            ? {}
            : { from: { part: resumed.part, stage: resumed.stage } }),
        }),
      );
    },
  };
}

export const runsIn = (runs: WorkflowRuns, workflow: string): WorkflowRun[] =>
  Object.values(runs).filter((run) => run.workflow === workflow);

export const needingUser = (runs: WorkflowRuns, workflow: string): number =>
  runsIn(runs, workflow).filter((run) => attentionOf(run).length > 0).length;

export function runsSummary(
  runs: WorkflowRuns,
  workflow: string,
  labels: WorkflowLabels,
): string {
  const all = runsIn(runs, workflow);
  const running = all.filter((run) => run.status === "running").length;
  if (running > 0) {
    return labels.workflowRunningCount.replace("{count}", String(running));
  }
  if (all.length === 0) {
    return labels.noWorkflowRuns;
  }
  return all.length === 1
    ? labels.oneWorkflowRun
    : labels.workflowRunCount.replace("{count}", String(all.length));
}

function runState(
  run: WorkflowRun,
  parts: readonly Part[],
  labels: WorkflowLabels,
): { state: State; text: string; attention?: true } {
  const [attention] = attentionOf(run);
  if (attention?.kind === "question") {
    return { state: "waiting", text: labels.workflowWaiting, attention: true };
  }
  if (run.status === "running") {
    const running = parts.filter((part) => partState(run, part) === "running");
    const [only] = running;
    if (only === undefined) {
      return { state: "running", text: labels.workflowRunning };
    }
    return {
      state: "running",
      text:
        running.length === 1
          ? only.name
          : labels.workflowRunningCount.replace(
              "{count}",
              String(running.length),
            ),
    };
  }
  const { text } = statusOf(run, parts, labels);
  if (attention?.kind === "failed") {
    return { state: "failed", text };
  }
  return { state: run.stopped ? "pending" : "done", text };
}

export function WorkflowTile() {
  return (
    <span className="stelis-chat-workflow-tile" aria-hidden="true">
      <WorkflowIcon strokeWidth={1.7} />
    </span>
  );
}

const SEGMENT: Record<State, string> = {
  pending: "st:bg-muted-foreground/20",
  running: "st:animate-pulse st:bg-primary",
  waiting: "st:bg-amber-500",
  done: "st:bg-emerald-500",
  failed: "st:bg-destructive",
};

function Progress({
  run,
  parts,
}: {
  run: WorkflowRun;
  parts: readonly Part[];
}) {
  return (
    <span aria-hidden="true" className="st:flex st:shrink-0 st:gap-0.5">
      {parts.map((part) => (
        <span
          key={part.id}
          className={cn(
            "st:h-1.5 st:w-4 st:rounded-full",
            SEGMENT[partState(run, part)],
          )}
        />
      ))}
    </span>
  );
}

function startedAt(run: WorkflowRun): string {
  const at = new Date(run.startedAt);
  const today = at.toDateString() === new Date().toDateString();
  return at.toLocaleString(undefined, {
    ...(today ? {} : { day: "numeric", month: "short" }),
    hour: "2-digit",
    minute: "2-digit",
  });
}

function elapsed(from: string, to: string): string {
  const seconds = Math.max(
    0,
    Math.round((Date.parse(to) - Date.parse(from)) / 1000),
  );
  if (seconds < 60) {
    return `${seconds}s`;
  }
  const minutes = Math.floor(seconds / 60);
  return minutes < 60
    ? `${minutes}m ${seconds % 60}s`
    : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

export function WorkflowRunList({
  workflow,
  runs,
  open,
  disabled,
  labels,
  stepAction,
  onOpen,
}: {
  workflow: Workflow;
  runs: WorkflowRuns;
  open?: string | undefined;
  disabled: boolean;
  labels: WorkflowLabels;
  stepAction?: StepSlot;
  onOpen(key: string | undefined): void;
}) {
  const client = useStelisClient();
  const [error, setError] = useState<string>();
  const name = workflowTitle(workflow);
  const parts = partsOf(workflow);
  const listed = runsIn(runs, workflow.id)
    .map((run) => ({ run, ...runState(run, parts, labels) }))
    .sort(
      (one, other) =>
        Number(attentionOf(other.run).length > 0) -
          Number(attentionOf(one.run).length > 0) ||
        other.run.startedAt.localeCompare(one.run.startedAt),
    );
  const start = async () => {
    try {
      const { workflowRunId } = await sendForResult(
        client,
        StartWorkflow.create({ workflow: workflow.id, input: {} }),
      );
      setError(undefined);
      if (typeof workflowRunId === "string") {
        onOpen(workflowRunId);
      }
    } catch (err) {
      setError(reason(err));
    }
  };
  return (
    <div className="stelis-chat-workflow-overview st:flex st:min-h-0 st:flex-1 st:flex-col st:overflow-y-auto st:p-6 st:text-sm st:text-foreground">
      <section
        aria-label={`${name}: ${labels.workflowRuns.toLowerCase()}`}
        className="st:grid st:shrink-0 st:gap-3"
      >
        <div className="st:flex st:min-h-8 st:items-center st:justify-between st:gap-3">
          <h3 className="st:m-0 st:flex st:items-center st:gap-2 st:text-sm st:font-semibold">
            {labels.workflowRuns}
            {listed.length === 0 ? null : (
              <span className="st:font-normal st:text-muted-foreground st:tabular-nums">
                {listed.length}
              </span>
            )}
          </h3>
          {workflow.needsInput ? null : (
            <Button
              size="sm"
              type="button"
              disabled={disabled}
              onClick={() => void start()}
            >
              <PlayIcon aria-hidden="true" />
              {labels.newWorkflowRun}
            </Button>
          )}
        </div>
        {error === undefined ? null : (
          <p className="stelis-chat-error st:rounded-md" role="alert">
            {error}
          </p>
        )}
        {listed.length === 0 ? (
          <p className="st:m-0 st:rounded-xl st:border st:border-dashed st:p-6 st:text-center st:text-muted-foreground">
            {labels.noWorkflowRuns}
          </p>
        ) : (
          <ul className="st:m-0 st:list-none st:divide-y st:overflow-hidden st:rounded-xl st:border st:p-0">
            {listed.map(({ run, state, text, attention }) => (
              <RunItem
                key={run.workflowRunId}
                workflow={workflow}
                run={run}
                state={state}
                status={text}
                attention={attention === true}
                shown={run.key === open}
                actions={listed.some(({ run }) => run.status !== "succeeded")}
                disabled={disabled}
                labels={labels}
                stepAction={stepAction}
                onToggle={() => onOpen(run.key === open ? undefined : run.key)}
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function StageRow({
  run,
  part,
  stage,
  children,
  stepAction,
}: {
  run: WorkflowRun;
  part: string;
  stage: Stage;
  children: ReactNode;
  stepAction: StepSlot | undefined;
}) {
  const step = stepOf(run, part, stage.stage);
  return (
    <div className="st:flex st:min-h-8 st:items-center st:gap-2">
      {children}
      {stage.bot === undefined ? null : (
        <span className="st:shrink-0 st:text-xs st:text-muted-foreground">
          @{stage.bot}
        </span>
      )}
      <span className="st:ml-auto st:flex st:shrink-0 st:items-center st:gap-4">
        {step === undefined ? null : stepAction?.(step)}
        {step?.endedAt === undefined ? null : (
          <span className="st:min-w-12 st:text-right st:text-xs st:text-muted-foreground st:tabular-nums">
            {elapsed(step.startedAt, step.endedAt)}
          </span>
        )}
      </span>
    </div>
  );
}

export type StepSlot = (step: WorkflowStep) => ReactNode;

const RUN_ACTION = "st:h-7 st:gap-1.5 st:px-2.5 st:text-xs";

function RunItem({
  workflow,
  run,
  state,
  status,
  attention,
  shown,
  actions,
  disabled,
  labels,
  stepAction,
  onToggle,
}: {
  workflow: Workflow;
  run: WorkflowRun;
  state: State;
  status: string;
  attention: boolean;
  shown: boolean;
  actions: boolean;
  disabled: boolean;
  labels: WorkflowLabels;
  stepAction: StepSlot | undefined;
  onToggle(): void;
}) {
  const controls = useRunControls(workflow, run, disabled);
  const stages = `stelis-chat-workflow-stages-${run.workflowRunId}`;
  return (
    <li
      className={cn(
        "stelis-chat-workflow-run-item",
        shown && "stelis-chat-workflow-run-view st:bg-muted/40",
      )}
    >
      <div className="st:flex st:items-center st:gap-3 st:pr-3 st:hover:bg-muted/60">
        <button
          type="button"
          aria-expanded={shown}
          aria-controls={stages}
          className="stelis-chat-workflow-run st:flex st:h-14 st:min-w-0 st:flex-1 st:items-center st:gap-2 st:pl-3 st:text-left st:outline-none st:focus-visible:bg-muted"
          onClick={onToggle}
        >
          <ChevronRightIcon
            aria-hidden="true"
            className={cn(
              "st:size-4 st:shrink-0 st:text-muted-foreground st:transition-transform",
              shown && "st:rotate-90",
            )}
          />
          <StateIcon state={state} labels={labels} hollow />
          <span className="st:grid st:min-w-0 st:flex-1 st:gap-0.5">
            <strong className="st:truncate st:font-medium">{run.title}</strong>
            <span
              role="status"
              className={cn(
                "st:truncate st:text-xs",
                attention ? ATTENTION_COLOR : "st:text-muted-foreground",
              )}
            >
              {status}
            </span>
          </span>
          <Progress run={run} parts={controls.parts} />
          <time
            dateTime={run.startedAt}
            className="st:w-28 st:shrink-0 st:text-right st:text-xs st:text-muted-foreground st:tabular-nums"
          >
            {startedAt(run)}
          </time>
        </button>
        {actions ? (
          <div className="st:flex st:w-40 st:shrink-0 st:items-center st:justify-end st:gap-1">
            {controls.pausable ? (
              <Button
                variant="outline"
                size="sm"
                type="button"
                className={RUN_ACTION}
                onClick={controls.pause}
              >
                <PauseIcon aria-hidden="true" className="st:size-3.5" />
                {labels.pauseWorkflow}
              </Button>
            ) : null}
            {controls.rerunnable ? (
              <Button
                variant="outline"
                size="sm"
                type="button"
                className={RUN_ACTION}
                disabled={controls.rerunDisabled}
                onClick={() => void controls.rerun()}
              >
                <RotateCwIcon aria-hidden="true" className="st:size-3.5" />
                {labels.rerunWorkflow}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      {controls.error === undefined ? null : (
        <p className="stelis-chat-error" role="alert">
          {controls.error}
        </p>
      )}
      {shown ? (
        <RunStages
          id={stages}
          workflow={workflow}
          run={run}
          controls={controls}
          labels={labels}
          stepAction={stepAction}
        />
      ) : null}
    </li>
  );
}

function RunStages({
  id,
  workflow,
  run: latest,
  controls,
  labels,
  stepAction,
}: {
  id: string;
  workflow: Workflow;
  run: WorkflowRun;
  controls: ReturnType<typeof useRunControls>;
  labels: WorkflowLabels;
  stepAction: StepSlot | undefined;
}) {
  const { parts } = controls;
  const name = workflowTitle(workflow);
  return (
    <div
      id={id}
      className="stelis-chat-workflow-run-panel st:pt-1 st:pr-3 st:pb-4 st:pl-[66px]"
    >
      <ol
        aria-label={`${name}: ${labels.workflowStages.toLowerCase()}`}
        className="st:m-0 st:grid st:list-none st:p-0"
      >
        {parts.map((part, index) => {
          const partIs = partState(latest, part);
          const idle = partIs === "pending";
          const states = stageStates(latest, part);
          const [only] = part.stages.length === 1 ? part.stages : [];
          const title = (
            <span
              className={cn(
                "st:min-w-0 st:truncate",
                idle && "st:text-muted-foreground",
              )}
            >
              {part.name}
            </span>
          );
          return (
            <li
              key={part.id}
              className="st:relative st:grid st:grid-cols-[28px_minmax(0,1fr)] st:gap-x-2 st:pb-1 st:last:pb-0"
            >
              {index < parts.length - 1 ? (
                <span
                  aria-hidden="true"
                  className="st:absolute st:top-[26px] st:-bottom-1.5 st:left-3.5 st:w-px st:-translate-x-1/2 st:bg-border"
                />
              ) : null}
              <span className="st:flex st:h-8 st:items-center">
                <StateIcon state={partIs} labels={labels} hollow />
              </span>
              <div className="st:min-w-0">
                {only === undefined ? (
                  <div className="st:flex st:min-h-8 st:items-center">
                    {title}
                  </div>
                ) : (
                  <StageRow
                    run={latest}
                    part={part.id}
                    stage={only}
                    stepAction={stepAction}
                  >
                    {title}
                  </StageRow>
                )}
                {part.stages.length > 1 ? (
                  <ul
                    aria-label={`${labels.workflowStages}: ${part.name}`}
                    className="st:m-0 st:grid st:list-none st:p-0"
                  >
                    {part.stages.map((stage, at) => (
                      <li
                        key={stage.stage}
                        className="st:text-muted-foreground"
                      >
                        <StageRow
                          run={latest}
                          part={part.id}
                          stage={stage}
                          stepAction={stepAction}
                        >
                          <StateIcon
                            state={states[at] ?? "pending"}
                            labels={labels}
                            small
                            hollow
                          />
                          <span className="st:min-w-0 st:truncate">
                            {stageLabel(stage.stage)}
                          </span>
                        </StageRow>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
