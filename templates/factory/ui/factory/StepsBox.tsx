import { cn } from "cn";
import { CircleCheckIcon, CircleXIcon } from "lucide-react";
import type { StageName } from "../../events/schema.ts";
import type { Step } from "../../projections/issues.ts";
import { labelOf } from "../../projections/status.ts";
import type { Shade } from "../../shared/view.ts";

const MARK: Record<Shade, string> = {
  pending: "not run",
  running: "running",
  done: "done",
  failed: "failed",
};

function marksOf(stages: StageName[], steps: Step[]): Shade[] {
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
  stages: StageName[];
  steps: Step[];
}) {
  if (stages.length === 0) {
    return null;
  }
  const marks = marksOf(stages, steps);
  return (
    <aside
      aria-label="Steps"
      className="sticky top-0 hidden w-56 shrink-0 py-3 pr-3 font-sans text-xs text-foreground @lg:block"
    >
      <div className="rounded-xl border bg-card px-3 py-2.5 shadow-xs">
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
      </div>
    </aside>
  );
}
