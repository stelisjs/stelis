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
  currentStep,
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
  const step = currentStep(run);
  const here = step?.workflow === part;
  if (here && run?.status === "running") {
    return "running";
  }
  if (here && run?.status === "failed" && !run.stopped) {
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
    return attentionOf(run) === undefined
      ? { text: "Running" }
      : { text: "Needs you", attention: true };
  }
  if (run.stopped) {
    return { text: "Stopped" };
  }
  if (run.status === "failed") {
    const step = currentStep(run);
    const part = described.nested.find(({ id }) => id === step?.workflow);
    const name =
      part === undefined ? stageLabel(step?.stage ?? "") : nameOf(part);
    return { text: `${name} failed` };
  }
  return { text: "Done" };
}

function startOf(
  run: WorkflowRun | undefined,
  parts: readonly string[],
): { label: string; only?: string[] } {
  if (parts.length === 0) {
    return { label: run === undefined ? "Start" : "Start again" };
  }
  const left = parts.filter((id) => !run?.done.includes(id));
  const done = parts.length - left.length;
  if (done === 0) {
    return { label: "Start" };
  }
  return done < parts.length
    ? { label: "Continue", only: left }
    : { label: "Start again" };
}

export function WorkflowBar({
  workflow,
  run,
  onStart,
}: {
  workflow: string;
  run: WorkflowRun | undefined;
  onStart: (only?: string[]) => void;
}) {
  const described = useStore((state) => state.described[workflow]);
  const { StopWorkflow, OpenRun } = useCommands();
  if (described === undefined) {
    return null;
  }
  const name = nameOf(described);
  const parts = described.nested;
  const running = run?.status === "running";
  const status = statusOf(run, described);
  const start = startOf(
    run,
    parts.map(({ id }) => id),
  );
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
          const partName = nameOf(part);
          return (
            <li key={part.id} className="flex items-center gap-1.5">
              <Icon
                role="img"
                aria-label={label}
                className={cn("size-4 shrink-0", color)}
              />
              <span>{partName}</span>
              {running ? null : (
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Run ${partName}`}
                  title={`Run ${partName}`}
                  onClick={() => onStart([part.id])}
                >
                  <PlayIcon />
                </Button>
              )}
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
        {running ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => StopWorkflow({ workflowRunId: run.workflowRunId })}
          >
            <SquareIcon />
            Stop
          </Button>
        ) : (
          <Button size="sm" onClick={() => onStart(start.only)}>
            <PlayIcon />
            {start.label}
          </Button>
        )}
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
