import {
  ChevronRightIcon,
  CircleCheckIcon,
  CircleIcon,
  CircleXIcon,
  LoaderCircleIcon,
  PlayIcon,
  SquareIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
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
import { foldFromSnapshot } from "./fold-from-snapshot.js";
import { useStelisClient } from "./provider.js";
import { sendForResult } from "./system-requests.js";
import { Button } from "./ui/button.js";

type Workflow = ChatChannel["workflows"][number];

export interface WorkflowLabels {
  workflows: string;
  startWorkflow: string;
  continueWorkflow: string;
  restartWorkflow: string;
  stopWorkflow: string;
  workflowStages: string;
  workflowRunning: string;
  workflowDone: string;
  workflowFailed: string;
  workflowStopped: string;
  workflowPending: string;
}

export const workflowLabels: WorkflowLabels = {
  workflows: "Workflows",
  startWorkflow: "Start",
  continueWorkflow: "Continue",
  restartWorkflow: "Start again",
  stopWorkflow: "Stop",
  workflowStages: "Stages",
  workflowRunning: "Running",
  workflowDone: "Done",
  workflowFailed: "Failed",
  workflowStopped: "Stopped",
  workflowPending: "Not run",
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

type StageState = "pending" | "running" | "done" | "failed" | "stopped";

function stageStates(
  { stages }: Workflow,
  run: WorkflowRun | undefined,
): StageState[] {
  return stages.map(({ workflow, stage }) => {
    const step = run?.steps.findLast(
      (each) => each.workflow === workflow && each.stage === stage,
    );
    if (step === undefined) {
      return run?.done.includes(workflow) ? "done" : "pending";
    }
    if (step.stopped) {
      return "stopped";
    }
    return step.status === "succeeded" ? "done" : step.status;
  });
}

function StageIcon({
  state,
  labels,
}: {
  state: StageState;
  labels: WorkflowLabels;
}) {
  const [Icon, label] = (
    {
      pending: [CircleIcon, labels.workflowPending],
      running: [LoaderCircleIcon, labels.workflowRunning],
      done: [CircleCheckIcon, labels.workflowDone],
      failed: [CircleXIcon, labels.workflowFailed],
      stopped: [CircleIcon, labels.workflowStopped],
    } as const
  )[state];
  return (
    <span
      className={`stelis-chat-workflow-state ${state}`}
      role="img"
      aria-label={label}
      title={label}
    >
      <Icon className={state === "running" ? "st:animate-spin" : undefined} />
    </span>
  );
}

function statusOf(
  run: WorkflowRun | undefined,
  labels: WorkflowLabels,
): string | undefined {
  const step = currentStep(run);
  if (run === undefined) {
    return undefined;
  }
  if (run.status === "running") {
    return step === undefined ? labels.workflowRunning : stageLabel(step.stage);
  }
  if (run.stopped) {
    return labels.workflowStopped;
  }
  if (run.status === "succeeded") {
    return labels.workflowDone;
  }
  return step === undefined
    ? labels.workflowFailed
    : `${stageLabel(step.stage)}: ${labels.workflowFailed.toLowerCase()}`;
}

function nextStart(
  { nested }: Workflow,
  run: WorkflowRun | undefined,
  labels: WorkflowLabels,
): { label: string; only?: string[] } {
  const ids = nested.map(({ id }) => id);
  const left = ids.filter((id) => !run?.done.includes(id));
  if (left.length > 0 && left.length < ids.length) {
    return { label: labels.continueWorkflow, only: left };
  }
  return {
    label: run === undefined ? labels.startWorkflow : labels.restartWorkflow,
  };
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
  const client = useStelisClient();
  const run = latest?.workflow === workflow.id ? latest : undefined;
  const running = run?.status === "running";
  const [open, setOpen] = useState(running);
  const [error, setError] = useState<string>();
  const name =
    typeof workflow.info?.["name"] === "string"
      ? workflow.info["name"]
      : workflow.id;
  const status = statusOf(run, labels);
  const states = stageStates(workflow, run);
  const next = nextStart(workflow, run, labels);
  const breakdown = `stelis-chat-workflow-${place.threadId ?? place.channelId}-${workflow.id}`;

  const send = async (pending: Parameters<typeof sendForResult>[1]) => {
    try {
      await sendForResult(client, pending);
      setError(undefined);
    } catch (err) {
      setError(reason(err));
    }
  };
  const { channelId, threadId } = place;
  const at = { channelId, ...(threadId === undefined ? {} : { threadId }) };

  return (
    <li className="stelis-chat-workflow">
      <div className="stelis-chat-workflow-bar">
        <button
          type="button"
          className="stelis-chat-workflow-toggle"
          aria-expanded={open}
          aria-controls={breakdown}
          onClick={() => setOpen(!open)}
        >
          <ChevronRightIcon aria-hidden="true" />
          <strong>{name}</strong>
          {status === undefined ? null : <span role="status">{status}</span>}
        </button>
        {run !== undefined && running ? (
          <>
            <StageIcon state="running" labels={labels} />
            <Button
              variant="ghost"
              size="icon-sm"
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
          </>
        ) : (
          <Button
            variant="ghost"
            size="icon-sm"
            type="button"
            aria-label={`${next.label} ${name}`}
            title={next.label}
            disabled={disabled || latest?.status === "running"}
            onClick={() =>
              void send(
                StartWorkflow.create({
                  ...at,
                  workflow: workflow.id,
                  input: run?.input ?? {},
                  ...(next.only === undefined ? {} : { only: next.only }),
                }),
              )
            }
          >
            <PlayIcon aria-hidden="true" />
          </Button>
        )}
      </div>
      {error === undefined ? null : (
        <p className="stelis-chat-error" role="alert">
          {error}
        </p>
      )}
      {open ? (
        <ol
          id={breakdown}
          className="stelis-chat-workflow-stages"
          aria-label={`${name}: ${labels.workflowStages.toLowerCase()}`}
        >
          {workflow.stages.map(({ workflow: part, stage }, index) => (
            <li key={`${part}/${stage}`}>
              <span>{stageLabel(stage)}</span>
              <StageIcon state={states[index]!} labels={labels} />
            </li>
          ))}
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
  const shown = workflows.filter(
    ({ id, needsInput }) =>
      latest?.workflow === id || (place.threadId === undefined && !needsInput),
  );
  if (shown.length === 0) {
    return null;
  }
  return (
    <ul className="stelis-chat-workflows" aria-label={labels.workflows}>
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
