import {
  CheckIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  CircleXIcon,
  DotIcon,
  LoaderCircleIcon,
  MessageCircleQuestionMarkIcon,
  PencilIcon,
  PlayIcon,
  SquareIcon,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import {
  WORKFLOWS_SNAPSHOT,
  type ChatChannel,
} from "../core/bots/projections/chat-projection.js";
import {
  stageLabel,
  workflowIn,
  workflowProjection,
  currentStep,
  type WorkflowRun,
  type WorkflowRuns,
  type WorkflowPlace,
} from "../core/workflows/projections/workflows.js";
import {
  StartWorkflow,
  StopWorkflow,
} from "../core/system/commands/stelis-commands.js";
import { reason } from "../shared/reason.js";
import { ChatMarkdown } from "./chat-markdown.js";
import { foldFromSnapshot } from "./fold-from-snapshot.js";
import { useStelisClient } from "./provider.js";
import { sendForResult } from "./system-requests.js";
import { Button } from "./ui/button.js";
import { Checkbox } from "./ui/checkbox.js";
import { cn } from "./ui/utils.js";

type Workflow = ChatChannel["workflows"][number];

export interface WorkflowLabels {
  workflows: string;
  startWorkflow: string;
  continueWorkflow: string;
  restartWorkflow: string;
  stopWorkflow: string;
  workflowStages: string;
  workflowRunning: string;
  workflowWaiting: string;
  workflowDone: string;
  workflowFailed: string;
  workflowStopped: string;
  workflowPending: string;
  workflowNotStarted: string;
  workflowPartsDone: string;
  workflowPartStopped: string;
  workflowPartFailed: string;
  editWorkflow: string;
  doneEditingWorkflow: string;
  runWorkflowPart: string;
  workflowPartSkipped: string;
  tryAgain: string;
}

export const workflowLabels: WorkflowLabels = {
  workflows: "Workflows",
  startWorkflow: "Start",
  continueWorkflow: "Continue",
  restartWorkflow: "Start again",
  stopWorkflow: "Stop",
  workflowStages: "Stages",
  workflowRunning: "Running",
  workflowWaiting: "Waiting for your reply",
  workflowDone: "Done",
  workflowFailed: "Failed",
  workflowStopped: "Stopped",
  workflowPending: "Not run",
  workflowNotStarted: "Not started",
  workflowPartsDone: "{done} of {total} done",
  workflowPartStopped: "{name} stopped",
  workflowPartFailed: "{name} failed",
  editWorkflow: "Edit the workflow",
  doneEditingWorkflow: "Done editing the workflow",
  runWorkflowPart: "Run {name}",
  workflowPartSkipped: "skipped",
  tryAgain: "Try again",
};

const none: WorkflowRuns = {};

export function useWorkflows(enabled: boolean): WorkflowRuns {
  const client = useStelisClient();
  const [state, setState] = useState(none);
  useEffect(() => {
    if (!enabled) {
      return;
    }
    const fold = foldFromSnapshot(WORKFLOWS_SNAPSHOT, workflowProjection);
    return client.subscribe((stream) => setState(fold(stream)));
  }, [client, enabled]);
  return enabled ? state : none;
}

type State = "pending" | "running" | "waiting" | "done" | "failed";

const STATE: Record<State, [LucideIcon, string]> = {
  pending: [DotIcon, "st:text-muted-foreground/50"],
  running: [LoaderCircleIcon, "st:animate-spin st:text-primary"],
  waiting: [MessageCircleQuestionMarkIcon, "st:text-amber-600"],
  done: [CircleCheckIcon, "st:text-emerald-600"],
  failed: [CircleXIcon, "st:text-destructive"],
};

function StateIcon({
  state,
  labels,
  small,
}: {
  state: State;
  labels: WorkflowLabels;
  small?: boolean;
}) {
  const [Icon, color] = STATE[state];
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
      <Icon
        aria-hidden="true"
        className={cn(small ? "st:size-3.5" : "st:size-4", color)}
      />
    </span>
  );
}

const nameOf = (described: Pick<Workflow, "id" | "info">) =>
  typeof described.info?.["name"] === "string"
    ? described.info["name"]
    : described.id;

interface Part {
  id: string;
  name: string;
  nested: boolean;
  stages: Workflow["stages"];
}

function partsOf(workflow: Workflow): Part[] {
  const parts: Part[] = [];
  for (const stage of workflow.stages) {
    if (stage.workflow === workflow.id) {
      parts.push({
        id: `${stage.workflow}/${stage.stage}`,
        name: stageLabel(stage.stage),
        nested: false,
        stages: [stage],
      });
      continue;
    }
    const last = parts.at(-1);
    if (last?.nested && last.id === stage.workflow) {
      last.stages.push(stage);
      continue;
    }
    const nested = workflow.nested.find(({ id }) => id === stage.workflow);
    parts.push({
      id: stage.workflow,
      name: nested === undefined ? stage.workflow : nameOf(nested),
      nested: true,
      stages: [stage],
    });
  }
  return parts;
}

const stateOfStep = (
  run: WorkflowRun | undefined,
  { workflow, stage }: Workflow["stages"][number],
): State | undefined => {
  const step = run?.steps.findLast(
    (each) => each.workflow === workflow && each.stage === stage,
  );
  if (step === undefined) {
    return undefined;
  }
  if (step.stopped) {
    return "pending";
  }
  if (step.status === "succeeded") {
    return "done";
  }
  return step.waiting ? "waiting" : step.status;
};

const partDone = (run: WorkflowRun | undefined, part: Part) =>
  part.nested
    ? run?.done.includes(part.id) === true
    : stateOfStep(run, part.stages[0]!) === "done";

function partState(run: WorkflowRun | undefined, part: Part): State {
  const current = currentStep(run);
  const here = part.stages.some(
    ({ workflow, stage }) =>
      current?.workflow === workflow && current.stage === stage,
  );
  if (here && current?.status === "failed" && !current.stopped) {
    return "failed";
  }
  if (partDone(run, part)) {
    return "done";
  }
  if (!here || run?.status !== "running") {
    return "pending";
  }
  return current?.waiting ? "waiting" : "running";
}

function stageStates(run: WorkflowRun | undefined, part: Part): State[] {
  const current = currentStep(run);
  const here = part.stages.some(
    ({ workflow }) => current?.workflow === workflow,
  );
  return part.stages.map((stage) =>
    here
      ? (stateOfStep(run, stage) ?? "pending")
      : partDone(run, part)
        ? "done"
        : "pending",
  );
}

function statusOf(
  run: WorkflowRun | undefined,
  parts: readonly Part[],
  labels: WorkflowLabels,
): { done: boolean; text: string } {
  const current = currentStep(run);
  const named = (step: { workflow: string; stage: string } | undefined) =>
    parts.find((part) =>
      part.stages.some(
        ({ workflow, stage }) =>
          step?.workflow === workflow && step.stage === stage,
      ),
    )?.name ?? nameOf({ id: run?.workflow ?? "", info: undefined });
  if (run?.stopped) {
    const stopped = current?.stopped
      ? current
      : (run.stages[run.steps.length] ?? current);
    return {
      done: false,
      text: labels.workflowPartStopped.replace("{name}", () => named(stopped)),
    };
  }
  if (current?.status === "failed") {
    return {
      done: false,
      text: labels.workflowPartFailed.replace("{name}", () => named(current)),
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
    } catch (err) {
      setError(reason(err));
    }
  };
  return [error, send] as const;
}

function WorkflowRow({
  place,
  workflow,
  latest,
  disabled,
  labels,
}: {
  place: WorkflowPlace;
  workflow: Workflow;
  latest: WorkflowRun | undefined;
  disabled: boolean;
  labels: WorkflowLabels;
}) {
  const run = latest?.workflow === workflow.id ? latest : undefined;
  const running = run?.status === "running";
  const waiting = running && currentStep(run)?.waiting === true;
  const [open, setOpen] = useState(running);
  const [editing, setEditing] = useState(false);
  const [skipped, setSkipped] = useState<readonly string[]>([]);
  const [error, send] = useSend();
  const name = nameOf(workflow);
  const parts = partsOf(workflow);
  const optional = parts.filter(({ nested }) => nested).map(({ id }) => id);
  const ticked = optional.filter((id) => !skipped.includes(id));
  const left = ticked.filter((id) => !run?.done.includes(id));
  const doneCount = ticked.length - left.length;
  const start =
    optional.length === 0
      ? run === undefined
        ? labels.startWorkflow
        : labels.restartWorkflow
      : doneCount === 0
        ? labels.startWorkflow
        : doneCount < ticked.length
          ? labels.continueWorkflow
          : labels.restartWorkflow;
  const expanded = open || editing;
  const status = waiting
    ? { done: false, text: labels.workflowWaiting }
    : running
      ? undefined
      : statusOf(run, parts, labels);
  const breakdown = `stelis-chat-workflow-${place.threadId ?? place.channelId}-${workflow.id}`;
  const { channelId, threadId } = place;
  const at = { channelId, ...(threadId === undefined ? {} : { threadId }) };
  const chosen = left.length > 0 ? left : ticked;
  const only = chosen.length === optional.length ? undefined : chosen;

  return (
    <li className="stelis-chat-workflow st:border-t st:text-sm st:text-foreground">
      <div className="st:flex st:h-12 st:items-center st:gap-1 st:pr-3 st:pl-2">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={breakdown}
          onClick={() => setOpen(!open)}
          className="st:flex st:h-8 st:min-w-0 st:flex-1 st:items-center st:gap-1 st:rounded-md st:pr-2 st:text-left st:outline-none st:hover:bg-muted st:focus-visible:ring-2 st:focus-visible:ring-ring/50"
        >
          <ChevronRightIcon
            aria-hidden="true"
            className={cn(
              "st:mx-1 st:size-4 st:shrink-0 st:text-muted-foreground st:transition-transform",
              expanded && "st:rotate-90",
            )}
          />
          <strong className="st:shrink-0 st:font-medium">{name}</strong>
          {status?.done ? <StateIcon state="done" labels={labels} /> : null}
          {status === undefined ? null : (
            <span
              role="status"
              className={cn(
                "st:truncate st:text-muted-foreground",
                !status.done && "st:ml-1",
              )}
            >
              {status.text}
            </span>
          )}
        </button>
        {running ? (
          <div className="st:flex st:shrink-0 st:items-center st:gap-1">
            <StateIcon
              state={waiting ? "waiting" : "running"}
              labels={labels}
            />
            <Button
              variant="ghost"
              size="icon"
              type="button"
              aria-label={`${labels.stopWorkflow} ${name}`}
              title={labels.stopWorkflow}
              onClick={() =>
                void send(
                  StopWorkflow.create({ workflowRunId: run.workflowRunId }),
                )
              }
            >
              <SquareIcon aria-hidden="true" />
            </Button>
          </div>
        ) : (
          <div className="st:flex st:shrink-0 st:items-center st:gap-1">
            {optional.length > 1 ? (
              <Button
                variant={editing ? "secondary" : "ghost"}
                size="icon"
                type="button"
                aria-label={
                  editing ? labels.doneEditingWorkflow : labels.editWorkflow
                }
                title={
                  editing ? labels.doneEditingWorkflow : labels.editWorkflow
                }
                onClick={() => {
                  setEditing(!editing);
                  setOpen(true);
                }}
              >
                {editing ? (
                  <CheckIcon aria-hidden="true" />
                ) : (
                  <PencilIcon aria-hidden="true" />
                )}
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="icon"
              type="button"
              aria-label={`${start} ${name}`}
              title={start}
              disabled={
                disabled ||
                editing ||
                latest?.status === "running" ||
                (optional.length > 0 && ticked.length === 0)
              }
              onClick={() =>
                void send(
                  StartWorkflow.create({
                    ...at,
                    workflow: workflow.id,
                    input: run?.input ?? {},
                    ...(only === undefined ? {} : { only }),
                  }),
                )
              }
            >
              <PlayIcon aria-hidden="true" />
            </Button>
          </div>
        )}
      </div>
      {error === undefined ? null : (
        <p className="stelis-chat-error" role="alert">
          {error}
        </p>
      )}
      {expanded ? (
        <ol
          id={breakdown}
          aria-label={`${name}: ${labels.workflowStages.toLowerCase()}`}
          className="st:m-0 st:grid st:list-none st:gap-1 st:pr-3 st:pb-3 st:pl-9"
        >
          {parts.map((part, index) => {
            const state = partState(run, part);
            const idle = state === "pending";
            const skip = skipped.includes(part.id);
            const states = stageStates(run, part);
            return (
              <li key={part.id}>
                <div className="st:flex st:h-7 st:items-center st:gap-3">
                  <span
                    className={cn(
                      "st:w-4 st:shrink-0 st:text-center st:text-xs st:tabular-nums",
                      idle
                        ? "st:text-muted-foreground/60"
                        : "st:text-muted-foreground",
                    )}
                  >
                    {index + 1}
                  </span>
                  <span
                    className={cn(
                      "st:min-w-0 st:flex-1 st:truncate",
                      idle && "st:text-muted-foreground",
                    )}
                  >
                    {part.name}
                  </span>
                  {editing && part.nested ? (
                    <span className="st:grid st:size-7 st:shrink-0 st:place-items-center">
                      <Checkbox
                        aria-label={labels.runWorkflowPart.replace(
                          "{name}",
                          () => part.name,
                        )}
                        checked={!skip}
                        onCheckedChange={() =>
                          setSkipped(
                            skip
                              ? skipped.filter((id) => id !== part.id)
                              : [...skipped, part.id],
                          )
                        }
                      />
                    </span>
                  ) : skip && idle ? (
                    <span className="st:shrink-0 st:text-xs st:text-muted-foreground/60">
                      {labels.workflowPartSkipped}
                    </span>
                  ) : (
                    <StateIcon state={state} labels={labels} />
                  )}
                </div>
                {part.stages.length > 1 ? (
                  <ul
                    aria-label={`${labels.workflowStages}: ${part.name}`}
                    className="st:mt-0 st:mr-0 st:mb-1 st:ml-2 st:grid st:list-none st:border-l st:pl-5"
                  >
                    {part.stages.map(({ stage }, at) => (
                      <li
                        key={stage}
                        className="st:flex st:h-6 st:items-center st:gap-3 st:text-muted-foreground"
                      >
                        <span className="st:grid st:w-3.5 st:shrink-0 st:place-items-center">
                          <span className="st:size-1 st:rounded-full st:bg-muted-foreground/60" />
                        </span>
                        <span className="st:min-w-0 st:flex-1 st:truncate">
                          {stageLabel(stage)}
                        </span>
                        <StateIcon
                          state={states[at] ?? "pending"}
                          labels={labels}
                          small
                        />
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ol>
      ) : null}
    </li>
  );
}

export function ChatWorkflows({
  place,
  workflows,
  runs,
  disabled,
  labels,
}: {
  place: WorkflowPlace;
  workflows: readonly Workflow[];
  runs: WorkflowRuns;
  disabled: boolean;
  labels: WorkflowLabels;
}) {
  const latest = workflowIn(runs, place);
  const shown = workflows.filter(({ id, needsInput }) =>
    place.threadId === undefined ? !needsInput : latest?.workflow === id,
  );
  if (shown.length === 0) {
    return null;
  }
  return (
    <ul
      className="stelis-chat-workflows st:shrink-0"
      aria-label={labels.workflows}
    >
      {shown.map((workflow) => (
        <WorkflowRow
          key={workflow.id}
          place={place}
          workflow={workflow}
          latest={latest}
          disabled={disabled}
          labels={labels}
        />
      ))}
    </ul>
  );
}

/** A workflow the page offers to start in a channel with its input, such as one for the item the page shows. */
export interface ChatStart {
  channelId: string;
  workflow: string;
  input: Record<string, unknown>;
  /** What the workflow is for, drawn as markdown like a message. */
  text: string;
  /** The button's label. Defaults to the workflow's name. */
  label?: string;
}

const sameInput = (one: unknown, other: unknown) =>
  JSON.stringify(one) === JSON.stringify(other);

export function ChatStartCard({
  start,
  workflows,
  runs,
  disabled,
  labels,
}: {
  start: ChatStart;
  workflows: readonly Workflow[];
  runs: WorkflowRuns;
  disabled: boolean;
  labels: WorkflowLabels;
}) {
  const [error, send] = useSend();
  const workflow = workflows.find(({ id }) => id === start.workflow);
  const latest = workflowIn(runs, { channelId: start.channelId });
  const run =
    latest?.workflow === start.workflow && sameInput(latest.input, start.input)
      ? latest
      : undefined;
  const label =
    start.label ?? (workflow === undefined ? start.workflow : nameOf(workflow));
  const step = currentStep(run);
  let progress: ReactNode = null;
  if (run?.status === "running") {
    progress = (
      <span className="st:flex st:min-w-0 st:items-center st:text-muted-foreground">
        <StateIcon
          state={step?.waiting ? "waiting" : "running"}
          labels={labels}
        />
        <span role="status" className="st:truncate">
          {step === undefined
            ? labels.workflowRunning
            : step.waiting
              ? `${stageLabel(step.stage)}: ${labels.workflowWaiting.toLowerCase()}`
              : stageLabel(step.stage)}
        </span>
      </span>
    );
  } else if (run?.status === "failed") {
    progress = (
      <span
        role="status"
        className="st:min-w-0 st:text-[0.8125rem] st:text-destructive"
      >
        {step === undefined
          ? labels.workflowFailed
          : labels.workflowPartFailed.replace("{name}", () =>
              stageLabel(step.stage),
            )}
        {step?.output === undefined ? null : `: ${step.output}`}
      </span>
    );
  }
  return (
    <section
      aria-label={label}
      className="stelis-chat-start st:shrink-0 st:border-t st:px-3 st:py-3 st:text-sm"
    >
      <div className="st:grid st:gap-3 st:rounded-2xl st:border st:bg-card st:px-3.5 st:py-3">
        <ChatMarkdown text={start.text} className="st:leading-normal" />
        <div className="st:flex st:flex-wrap st:items-center st:justify-between st:gap-2">
          {progress}
          {run?.status === "running" ? (
            <Button
              variant="ghost"
              size="sm"
              type="button"
              className="st:ml-auto"
              onClick={() =>
                void send(
                  StopWorkflow.create({ workflowRunId: run.workflowRunId }),
                )
              }
            >
              <SquareIcon aria-hidden="true" />
              {labels.stopWorkflow}
            </Button>
          ) : (
            <Button
              size="sm"
              type="button"
              className="st:ml-auto"
              disabled={disabled || latest?.status === "running"}
              onClick={() =>
                void send(
                  StartWorkflow.create({
                    channelId: start.channelId,
                    workflow: start.workflow,
                    input: start.input,
                  }),
                )
              }
            >
              <PlayIcon aria-hidden="true" />
              {run?.status === "failed" ? labels.tryAgain : label}
            </Button>
          )}
        </div>
        {error === undefined ? null : (
          <p className="stelis-chat-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
