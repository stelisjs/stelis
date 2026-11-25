import {
  ArrowLeftIcon,
  LoaderIcon,
  PlayIcon,
  TerminalIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  SessionTerminal,
  useStelisClient,
  type TerminalRun,
} from "stelisjs/react";
import type { Issue, Step } from "../../projections/issues.ts";
import { currentStep, labelOf } from "../../projections/status.ts";
import { RunStage } from "./actions.tsx";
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
  const halted = issue.status === "failed" || issue.status === "stopped";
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
      {halted && step === currentStep(issue) && <RunStage issue={issue} />}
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

function useTerminal(runId: string | undefined): TerminalRun | undefined {
  const client = useStelisClient();
  const [terminals, setTerminals] = useState<readonly TerminalRun[]>([]);
  useEffect(() => client.subscribeTerminals(setTerminals), [client]);
  return terminals.find((terminal) => terminal.runId === runId);
}

function ReopenButton({ runId }: { runId: string }) {
  const { ReopenRun } = useCommands();
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={ReopenRun.isInFlight}
      onClick={() => ReopenRun({ runId })}
    >
      {ReopenRun.isInFlight ? (
        <LoaderIcon className="animate-spin" />
      ) : (
        <PlayIcon />
      )}
      Reopen
    </Button>
  );
}

export function SessionPage({ issue, step }: { issue: Issue; step: Step }) {
  const { OpenIssue } = useCommands();
  const { runId } = step;
  const terminal = useTerminal(runId);
  const live = terminal?.status === "running";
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
        <span className="flex-1 font-medium">
          {labelOf(step.stage)} session
        </span>
        {runId && !live && step.status !== "running" && (
          <ReopenButton runId={runId} />
        )}
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg bg-[#282c34] p-1.5 [&_.xterm]:h-full [&>.terminal]:min-h-0 [&>.terminal]:flex-1">
        {runId && terminal && <SessionTerminal runId={runId} running={live} />}
      </div>
    </div>
  );
}
