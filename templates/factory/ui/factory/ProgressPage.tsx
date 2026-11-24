import { cn } from "cn";
import type { Issue, Step } from "../../projections/issues.ts";
import {
  currentStep,
  failedStep,
  labelOf,
  statusOf,
} from "../../projections/status.ts";
import { RunStage } from "./actions.tsx";
import { Output } from "./Output.tsx";
import { useCommands } from "./store.ts";
import { DOT, duration, firstLine, timeOf } from "./view.ts";

function EndedStep({ issueNum, step }: { issueNum: number; step: Step }) {
  const { OpenIssue } = useCommands();
  const { stepId, stage, status, startedAt, endedAt = startedAt } = step;
  return (
    <li>
      <button
        type="button"
        className="flex w-full items-baseline gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-muted"
        onClick={() => OpenIssue({ issueNum, stepId })}
      >
        <span className={cn("size-2 shrink-0 rounded-full", DOT[status])} />
        <span className="w-20 shrink-0 font-medium">{labelOf(stage)}</span>
        <span className="w-16 shrink-0 text-muted-foreground">{status}</span>
        <span className="w-16 shrink-0 text-muted-foreground tabular-nums">
          {duration(startedAt, endedAt)}
        </span>
        <span className="min-w-0 flex-1 truncate text-muted-foreground">
          {firstLine(step.message ?? step.output)}
        </span>
      </button>
    </li>
  );
}

function Current({ issue }: { issue: Issue }) {
  const failed = failedStep(issue);
  if (failed) {
    return (
      <section className="grid gap-3">
        <h2 className="text-lg font-semibold">
          {labelOf(failed.stage)} failed
        </h2>
        <p className="text-muted-foreground">
          at {timeOf(failed.endedAt ?? failed.startedAt)}
        </p>
        {failed.output && <Output text={failed.output} />}
        <RunStage issue={issue} />
      </section>
    );
  }
  const current = currentStep(issue);
  if (current && statusOf(issue) === "stopped") {
    return (
      <section className="grid gap-3">
        <h2 className="text-lg font-semibold">
          {labelOf(current.stage)} is done
        </h2>
        <p className="text-muted-foreground">
          at {timeOf(current.endedAt ?? current.startedAt)}
        </p>
        <RunStage issue={issue} />
      </section>
    );
  }
  const running = current?.status === "running" ? current : undefined;
  return (
    <section className="grid gap-1">
      <h2 className="text-lg font-semibold">
        {running ? `${labelOf(running.stage)} is running` : "Starting"}
      </h2>
      {running && (
        <p className="text-muted-foreground">
          since {timeOf(running.startedAt)}
        </p>
      )}
    </section>
  );
}

export function ProgressPage({ issue }: { issue: Issue }) {
  const ended = issue.steps.filter((step) => step.endedAt).toReversed();
  return (
    <div className="grid gap-6">
      <Current issue={issue} />
      {ended.length > 0 && (
        <ul aria-label="Ended steps" className="grid">
          {ended.map((step) => (
            <EndedStep
              key={step.stepId}
              issueNum={issue.issueNum}
              step={step}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
