import {
  CheckIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleXIcon,
  DotIcon,
  LoaderCircleIcon,
  PencilIcon,
  PlayIcon,
} from "lucide-react";
import { useState, type ComponentType, type ReactNode } from "react";
import type { ScenarioInfo } from "../../events/schema.ts";
import {
  currentStep,
  statusOf,
  type Job,
} from "../../projections/jobSearch.ts";
import { labelOf } from "../../projections/status.ts";
import { Button } from "./components/ui/button.tsx";
import { Checkbox } from "./components/ui/checkbox.tsx";
import { cn } from "./lib/utils.ts";
import { useCommands, useStore } from "./store.ts";

export const ANSWERS = "application/answers.md";
const FORM_SCENARIO = "answer-form";

type State = "pending" | "running" | "done" | "failed" | "attention";

const STATE_LABEL: Record<State, string> = {
  pending: "Not run",
  running: "Running",
  done: "Done",
  failed: "Failed",
  attention: "Needs your answer",
};

export function StatusIcon({
  icon: Icon,
  label,
  className,
}: {
  icon: ComponentType<{ className?: string }>;
  label: string;
  className: string;
}) {
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className="grid size-7 shrink-0 place-items-center"
    >
      <Icon className={cn("size-4", className)} />
    </span>
  );
}

function StateIcon({
  state,
  label = STATE_LABEL[state],
  small,
}: {
  state: State;
  label?: string;
  small?: boolean;
}) {
  const size = small ? "size-3.5" : "size-4";
  switch (state) {
    case "done":
      return (
        <StatusIcon
          icon={CircleCheckIcon}
          label={label}
          className={cn(size, "text-done")}
        />
      );
    case "running":
      return (
        <StatusIcon
          icon={LoaderCircleIcon}
          label={label}
          className={cn(size, "animate-spin text-progress")}
        />
      );
    case "attention":
      return (
        <StatusIcon
          icon={CircleAlertIcon}
          label={label}
          className={cn(size, "text-attention")}
        />
      );
    case "failed":
      return (
        <StatusIcon
          icon={CircleXIcon}
          label={label}
          className={cn(size, "text-destructive")}
        />
      );
    case "pending":
      return (
        <StatusIcon
          icon={DotIcon}
          label={label}
          className="text-muted-foreground/50"
        />
      );
  }
}

function scenarioStateOf(job: Job | undefined, id: string): State {
  if (job?.scenario === id && currentStep(job)?.status === "failed") {
    return "failed";
  }
  if (job?.done.includes(id)) {
    return "done";
  }
  return job?.scenario === id && statusOf(job) === "running"
    ? "running"
    : "pending";
}

function stageStatesOf(
  job: Job | undefined,
  { id, stages }: ScenarioInfo,
): State[] {
  if (job?.scenario !== id) {
    return stages.map(() => (job?.done.includes(id) ? "done" : "pending"));
  }
  const reached = stages.indexOf(currentStep(job)?.stage ?? "");
  return stages.map((stage, at) => {
    const latest = job.steps.findLast((step) => step.stage === stage);
    return latest === undefined || (reached !== -1 && at > reached)
      ? "pending"
      : latest.status;
  });
}

function Breakdown({
  jobNum,
  job,
  scenarios,
  files,
  unanswered,
  editing,
  skipped,
}: {
  jobNum: number;
  job: Job | undefined;
  scenarios: ScenarioInfo[];
  files: ReadonlySet<string>;
  unanswered: number;
  editing: boolean;
  skipped: readonly string[];
}) {
  const { OpenJobFile, ToggleScenario } = useCommands();
  return (
    <ol id="workflow-breakdown" className="grid gap-1 pr-3 pb-3 pl-9">
      {scenarios.map((scenario, at) => {
        const { id, name, file, stages } = scenario;
        const ran = scenarioStateOf(job, id);
        const state =
          ran === "done" && id === FORM_SCENARIO && unanswered > 0
            ? "attention"
            : ran;
        const idle = ran === "pending";
        const skip = skipped.includes(id);
        const states = stageStatesOf(job, scenario);
        return (
          <li key={id}>
            <div className="flex h-7 items-center gap-3">
              <span
                className={cn(
                  "w-4 shrink-0 text-center text-xs tabular-nums",
                  idle ? "text-muted-foreground/60" : "text-muted-foreground",
                )}
              >
                {at + 1}
              </span>
              {files.has(file) ? (
                <button
                  type="button"
                  title={`Open ${file.slice(file.lastIndexOf("/") + 1)}`}
                  onClick={() => OpenJobFile({ jobNum, path: file })}
                  className="min-w-0 flex-1 truncate rounded-sm text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
                >
                  {name}
                </button>
              ) : (
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate",
                    idle && "text-muted-foreground",
                  )}
                >
                  {name}
                </span>
              )}
              {editing ? (
                <span className="grid size-7 shrink-0 place-items-center">
                  <Checkbox
                    aria-label={`Run ${name}`}
                    checked={!skip}
                    onCheckedChange={() =>
                      ToggleScenario({ jobNum, scenario: id })
                    }
                  />
                </span>
              ) : skip && idle ? (
                <span className="shrink-0 text-xs text-muted-foreground/60">
                  skipped
                </span>
              ) : (
                <StateIcon state={state} />
              )}
            </div>
            {stages.length > 1 && (
              <ul
                aria-label={`Stages of ${name}`}
                className="mb-1 ml-2 grid border-l pl-5"
              >
                {stages.map((stage, index) => (
                  <li
                    key={stage}
                    className="flex h-6 items-center gap-3 text-muted-foreground"
                  >
                    <span className="grid w-3.5 shrink-0 place-items-center">
                      <span className="size-1 rounded-full bg-muted-foreground/60" />
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      {labelOf(stage)}
                    </span>
                    <StateIcon state={states[index] ?? "pending"} small />
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function statusText(
  job: Job | undefined,
  scenarios: ScenarioInfo[],
  unanswered: number,
): { icon?: ReactNode; text: ReactNode } {
  if (job !== undefined && currentStep(job)?.status === "failed") {
    const name = scenarios.find(({ id }) => id === job.scenario)?.name;
    return { text: `${name ?? job.scenario} failed` };
  }
  const done = scenarios.filter(({ id }) => job?.done.includes(id)).length;
  if (done === 0) {
    return { text: "Not started" };
  }
  if (done < scenarios.length) {
    return { text: `${done} of ${scenarios.length} done` };
  }
  if (unanswered > 0) {
    return {
      icon: <StateIcon state="attention" label="Done" />,
      text: <span className="text-attention">{unanswered} to answer</span>,
    };
  }
  return { icon: <StateIcon state="done" />, text: "Done" };
}

const startLabel = (done: number, ticked: number) =>
  done === 0 ? "Start" : done < ticked ? "Continue" : "Start again";

export function Workflow({
  jobNum,
  job,
  files,
  unanswered,
}: {
  jobNum: number;
  job: Job | undefined;
  files: ReadonlySet<string>;
  unanswered: number;
}) {
  const scenarios = useStore((state) => state.scenarios);
  const skipped = useStore((state) => state.skipped[jobNum]) ?? [];
  const { StartWorkflow } = useCommands();
  const running = statusOf(job) === "running";
  const [open, setOpen] = useState(running);
  const [editing, setEditing] = useState(false);
  const ticked = scenarios
    .map(({ id }) => id)
    .filter((id) => !skipped.includes(id));
  const left = ticked.filter((id) => !job?.done.includes(id));
  const start = startLabel(ticked.length - left.length, ticked.length);
  const expanded = open || editing;
  const status = running ? undefined : statusText(job, scenarios, unanswered);
  return (
    <section
      aria-label="Workflow"
      className="shrink-0 border-t font-sans text-sm text-foreground"
    >
      <div className="flex h-12 items-center gap-1 pr-3 pl-2">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls="workflow-breakdown"
          onClick={() => setOpen(!open)}
          className="flex h-8 min-w-0 flex-1 items-center gap-1 rounded-md pr-2 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <ChevronRightIcon
            className={cn(
              "mx-1 size-4 shrink-0 text-muted-foreground transition-transform",
              expanded && "rotate-90",
            )}
          />
          <span className="shrink-0 font-medium">Workflow</span>
          {status?.icon}
          {status !== undefined && (
            <span
              role="status"
              className={cn(
                "truncate text-muted-foreground",
                !status.icon && "ml-1",
              )}
            >
              {status.text}
            </span>
          )}
        </button>
        {running ? (
          <StateIcon state="running" />
        ) : (
          <div className="flex shrink-0 items-center gap-1">
            <Button
              variant={editing ? "secondary" : "ghost"}
              size="icon"
              aria-label={
                editing ? "Done editing the workflow" : "Edit the workflow"
              }
              title={
                editing ? "Done editing the workflow" : "Edit the workflow"
              }
              onClick={() => setEditing(!editing)}
            >
              {editing ? <CheckIcon /> : <PencilIcon />}
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={start}
              title={start}
              disabled={editing || ticked.length === 0}
              onClick={() =>
                StartWorkflow({
                  jobNum,
                  scenarios: left.length > 0 ? left : ticked,
                })
              }
            >
              <PlayIcon className="size-4" />
            </Button>
          </div>
        )}
      </div>
      {expanded && (
        <Breakdown
          jobNum={jobNum}
          job={job}
          scenarios={scenarios}
          files={files}
          unanswered={unanswered}
          editing={editing}
          skipped={skipped}
        />
      )}
    </section>
  );
}
