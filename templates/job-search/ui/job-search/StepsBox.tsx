import { CircleCheckIcon, CircleXIcon } from "lucide-react";
import type { StepStatus } from "../../events/schema.ts";
import type { Step } from "../../projections/jobSearch.ts";
import { labelOf } from "../../projections/status.ts";
import { cn } from "./lib/utils.ts";

type Shade = StepStatus | "pending";

const MARK: Record<Shade, string> = {
  pending: "not run",
  running: "running",
  done: "done",
  failed: "failed",
};

function marksOf(stages: string[], steps: Step[]): Shade[] {
  const current = steps.at(-1);
  const reached = current === undefined ? -1 : stages.indexOf(current.stage);
  return stages.map((stage, at) => {
    const latest = steps.findLast((step) => step.stage === stage);
    return latest === undefined || (reached !== -1 && at > reached)
      ? "pending"
      : latest.status;
  });
}

function Mark({ mark, number }: { mark: Shade; number: number }) {
  if (mark === "done") {
    return (
      <CircleCheckIcon
        role="img"
        aria-label={MARK.done}
        className="size-4 shrink-0 text-done"
      />
    );
  }
  if (mark === "failed") {
    return (
      <CircleXIcon
        role="img"
        aria-label={MARK.failed}
        className="size-4 shrink-0 text-destructive"
      />
    );
  }
  return (
    <span
      role="img"
      aria-label={MARK[mark]}
      className={cn(
        "grid size-4 shrink-0 place-items-center rounded-full text-[0.625rem] leading-none tabular-nums",
        mark === "running"
          ? "bg-progress text-white"
          : "bg-foreground/10 text-muted-foreground",
      )}
    >
      {number}
    </span>
  );
}

export function StepsBox({
  stages,
  steps,
}: {
  stages: string[];
  steps: Step[];
}) {
  if (stages.length === 0) {
    return null;
  }
  const marks = marksOf(stages, steps);
  return (
    <aside
      aria-label="Steps"
      className="w-64 rounded-xl border bg-card px-3 py-2.5 font-sans text-xs text-foreground shadow-xs"
    >
      <h3 className="pb-1.5">Steps ({stages.length})</h3>
      <ol>
        {stages.map((stage, at) => {
          const running = marks[at] === "running";
          return (
            <li
              key={stage}
              aria-current={running ? "step" : undefined}
              className={cn(
                "flex items-center gap-2 rounded-md py-1 pr-1.5 pl-3",
                running && "bg-foreground/5",
              )}
            >
              <Mark mark={marks[at] ?? "pending"} number={at + 1} />
              <span className="min-w-0 truncate">{labelOf(stage)}</span>
            </li>
          );
        })}
      </ol>
    </aside>
  );
}
