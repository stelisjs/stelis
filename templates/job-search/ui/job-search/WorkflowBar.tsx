import {
  CircleCheckIcon,
  CircleIcon,
  CircleXIcon,
  LoaderCircleIcon,
  PlayIcon,
  SquareIcon,
  type LucideIcon,
} from "lucide-react";
import {
  attentionOf,
  failedStep,
  resumedStep,
  runningSteps,
  stageLabel,
  type WorkflowDescription,
  type WorkflowRun,
} from "stelisjs/events";
import { Button } from "./components/ui/button.tsx";
import { cn } from "./lib/utils.ts";
import { useCommands, useStore } from "./store.ts";

type PartState = "pending" | "running" | "done" | "failed";

const PART: Record<PartState, [LucideIcon, string, string]> = {
  pending: [CircleIcon, "text-muted-foreground", "Not run"],
  running: [LoaderCircleIcon, "animate-spin text-attention", "Running"],
  done: [CircleCheckIcon, "text-emerald-600", "Done"],
  failed: [CircleXIcon, "text-destructive", "Failed"],
};

const nameOf = ({ id, info }: Pick<WorkflowDescription, "id" | "info">) =>
  typeof info?.["name"] === "string" ? info["name"] : id;

function partState(run: WorkflowRun | undefined, part: string): PartState {
  if (runningSteps(run).some((step) => step.part === part)) {
    return "running";
  }
  if (failedStep(run)?.part === part) {
    return "failed";
  }
  return run?.done.includes(part) ? "done" : "pending";
}

function statusOf(
  run: WorkflowRun | undefined,
  described: WorkflowDescription,
): { text: string; attention?: true } {
  if (run === undefined) {
    return { text: "Not started" };
  }
  if (run.status === "running") {
    return attentionOf(run).length === 0
      ? { text: "Running" }
      : { text: "Needs you", attention: true };
  }
  if (run.stopped) {
    return { text: "Stopped" };
  }
  if (run.status === "failed") {
    const step = failedStep(run);
    const part = described.parts.find(({ id }) => id === step?.part);
    const name =
      part === undefined ? stageLabel(step?.stage ?? "") : nameOf(part);
    return { text: `${name} failed` };
  }
  return { text: "Done" };
}

interface RunControls {
  run: WorkflowRun | undefined;
  onStart?: () => void;
  onContinue?: (from: { part: string; stage: string }) => void;
}

function RunButton({ run, onStart, onContinue }: RunControls) {
  const { StopWorkflow } = useCommands();
  if (run?.status === "running") {
    return (
      <Button
        size="sm"
        variant="outline"
        onClick={() => StopWorkflow({ workflowRunId: run.workflowRunId })}
      >
        <SquareIcon />
        Stop
      </Button>
    );
  }
  const stopped = run?.status === "failed" ? resumedStep(run) : undefined;
  if (stopped !== undefined && onContinue !== undefined) {
    return (
      <Button
        size="sm"
        onClick={() => onContinue({ part: stopped.part, stage: stopped.stage })}
      >
        <PlayIcon />
        Continue
      </Button>
    );
  }
  if (onStart === undefined) {
    return null;
  }
  return (
    <Button size="sm" onClick={onStart}>
      <PlayIcon />
      {run === undefined ? "Start" : "Start again"}
    </Button>
  );
}

export function WorkflowBar({
  workflow,
  run,
  onStart,
  onContinue,
}: RunControls & { workflow: string }) {
  const described = useStore((state) => state.described[workflow]);
  const { OpenRun } = useCommands();
  if (described === undefined) {
    return null;
  }
  const name = nameOf(described);
  const { parts } = described;
  const status = statusOf(run, described);
  return (
    <section
      aria-label={name}
      className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border px-3 py-2 text-sm"
    >
      <strong className="font-medium">{name}</strong>
      <ol aria-label="Parts" className="flex flex-wrap items-center gap-3">
        {parts.map((part) => {
          const state = partState(run, part.id);
          const [Icon, color, label] = PART[state];
          return (
            <li key={part.id} className="flex items-center gap-1.5">
              <Icon
                role="img"
                aria-label={label}
                className={cn("size-4 shrink-0", color)}
              />
              <span>{nameOf(part)}</span>
            </li>
          );
        })}
      </ol>
      <span className="ml-auto flex items-center gap-2">
        <span
          role="status"
          className={cn(
            status.attention
              ? "font-medium text-attention"
              : "text-muted-foreground",
          )}
        >
          {status.text}
        </span>
        <RunButton run={run} onStart={onStart} onContinue={onContinue} />
        {run === undefined ? null : (
          <Button
            size="sm"
            variant="outline"
            onClick={() => OpenRun({ workflow, run: run.key })}
          >
            Check progress
          </Button>
        )}
      </span>
    </section>
  );
}
