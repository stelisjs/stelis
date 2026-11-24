import { ArrowLeftIcon, TerminalIcon } from "lucide-react";
import { SessionTerminal } from "stelisjs/react";
import type { Issue, Step } from "../../projections/issues.ts";
import { labelOf } from "../../projections/status.ts";
import { Button } from "./components/ui/button.tsx";
import { Output } from "./Output.tsx";
import { useCommands } from "./store.ts";
import { duration, timeOf } from "./view.ts";

const hasSession = (step: Step) => step.sessionId !== undefined;

function OpenSessionButton({
  issueNum,
  step,
}: {
  issueNum: number;
  step: Step;
}) {
  const { OpenIssue } = useCommands();
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={step.runId === undefined}
      onClick={() =>
        OpenIssue({ issueNum, stepId: step.stepId, session: true })
      }
    >
      <TerminalIcon />
      Open session
    </Button>
  );
}

export function StepPage({ issue, step }: { issue: Issue; step: Step }) {
  const { stage, status, startedAt, endedAt } = step;
  return (
    <div className="grid gap-4">
      <section className="grid gap-1">
        <h2 className="text-lg font-semibold">
          {labelOf(stage)} · {status}
        </h2>
        <p className="text-muted-foreground">
          started {timeOf(startedAt)}
          {endedAt &&
            `, ended ${timeOf(endedAt)} after ${duration(startedAt, endedAt)}`}
          {step.sha && ` · ${step.sha.slice(0, 10)}`}
        </p>
      </section>
      {hasSession(step) && (
        <div>
          <OpenSessionButton issueNum={issue.issueNum} step={step} />
        </div>
      )}
      {step.prompt && (
        <Output text={step.prompt} className="font-sans text-sm" />
      )}
      {step.message && (
        <Output text={step.message} className="font-sans text-sm" />
      )}
      {step.output && <Output text={step.output} />}
    </div>
  );
}

export function SessionPage({ issue, step }: { issue: Issue; step: Step }) {
  const { OpenIssue } = useCommands();
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex items-center gap-2">
        <Button
          variant="ghost"
          size="sm"
          onClick={() =>
            OpenIssue({ issueNum: issue.issueNum, stepId: step.stepId })
          }
        >
          <ArrowLeftIcon />
          Back
        </Button>
        <span className="font-medium">{labelOf(step.stage)} session</span>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg bg-[#282c34] p-1.5 [&_.xterm]:h-full [&>.terminal]:min-h-0 [&>.terminal]:flex-1">
        {step.runId && (
          <SessionTerminal
            runId={step.runId}
            running={step.status === "running"}
          />
        )}
      </div>
    </div>
  );
}
