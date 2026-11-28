import { LoaderIcon, PlayIcon, TerminalIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";
import {
  SessionTerminal,
  useStelisClient,
  type StepLine,
  type TerminalRun,
} from "stelisjs/react";
import { Plan } from "../../commands/commands.ts";
import type { Issue, Step } from "../../projections/issues.ts";
import {
  activeStep,
  labelOf,
  latestStep,
  linesOf,
} from "../../projections/status.ts";
import { ApproveButton, RejectButton, RunStageButton } from "./actions.tsx";
import { Button } from "../../shared/components/ui/button.tsx";
import { Trace } from "./components/ui/trace.tsx";
import { Output } from "./Output.tsx";
import { StepTrace } from "./StepTrace.tsx";
import { useCommands, useStore } from "../../shared/store.ts";

interface RunProps {
  issue: Issue;
  step: Step;
}

const ACTIONS = "flex flex-wrap items-center gap-1.5";

function Actions({ issue }: { issue: Issue }) {
  const { issueNum, status } = issue;
  if (status === "waiting-approval") {
    return (
      <div className={ACTIONS}>
        <RejectButton issue={issue} />
        <ApproveButton issueNum={issueNum} />
      </div>
    );
  }
  if (status === "failed" || status === "stopped") {
    return (
      <div className={ACTIONS}>
        <RunStageButton issue={issue} />
      </div>
    );
  }
  return null;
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

function OpenSession({ issue, step }: RunProps) {
  const { OpenIssue } = useCommands();
  const { issueNum } = issue;
  const { stepId, runId } = step;
  const terminal = useTerminal(runId);
  const live = terminal?.status === "running";
  return (
    <div className="grid gap-2">
      <div className="flex items-center gap-2">
        <Button
          variant="outline"
          size="sm"
          onClick={() => OpenIssue({ issueNum, stepId })}
        >
          <XIcon />
          Close session
        </Button>
        {runId &&
          step.sessionId !== undefined &&
          !live &&
          step.status !== "running" && <ReopenButton runId={runId} />}
      </div>
      <div className="flex h-[60vh] flex-col overflow-hidden rounded-lg bg-[#282c34] p-1.5 [&_.xterm]:h-full [&>.terminal]:min-h-0 [&>.terminal]:flex-1">
        {runId && terminal && <SessionTerminal runId={runId} running={live} />}
      </div>
    </div>
  );
}

function Session({ issue, step }: RunProps) {
  const { OpenIssue } = useCommands();
  const open = useStore(
    (state) => state.session === true && state.stepId === step.stepId,
  );
  if (open) {
    return <OpenSession issue={issue} step={step} />;
  }
  return (
    <div>
      <Button
        variant="outline"
        size="sm"
        disabled={step.runId === undefined}
        onClick={() =>
          OpenIssue({
            issueNum: issue.issueNum,
            stepId: step.stepId,
            session: true,
          })
        }
      >
        <TerminalIcon />
        Open session
      </Button>
    </div>
  );
}

function SessionLine({ issue, step, line }: RunProps & { line: StepLine }) {
  const named = useStore((state) => state.stepId === step.stepId);
  const plan = latestStep(issue, Plan.name) === step ? issue.plan : undefined;
  const message = line.status === "done" ? (plan ?? step.message) : undefined;
  const { output: _, ...untold } = line;
  return (
    <StepTrace
      stage={labelOf(step.stage)}
      step={message ? untold : line}
      defaultOpen={named}
    >
      {step.prompt && <Output text={step.prompt} className="font-sans" />}
      {message && <Output text={message} className="max-h-none font-sans" />}
      {step.sessionId !== undefined && <Session issue={issue} step={step} />}
    </StepTrace>
  );
}

function CommandLine({ issue, step, line }: RunProps & { line: StepLine }) {
  const named = useStore((state) => state.stepId === step.stepId);
  return (
    <StepTrace stage={labelOf(step.stage)} step={line} defaultOpen={named}>
      {step.runId !== undefined && <Session issue={issue} step={step} />}
    </StepTrace>
  );
}

export function RunGroup({ issue, step }: RunProps) {
  const label = labelOf(step.stage);
  return (
    <section
      aria-label={label}
      className="my-1 grid grid-cols-1 gap-2 pl-3 font-sans text-sm text-foreground"
    >
      <Trace>
        {linesOf(step).map((line) =>
          line.kind === "session" ? (
            <SessionLine key={line.id} issue={issue} step={step} line={line} />
          ) : line.id === step.stepId ? (
            <StepTrace key={line.id} stage={label} step={line} />
          ) : (
            <CommandLine key={line.id} issue={issue} step={step} line={line} />
          ),
        )}
      </Trace>
      {activeStep(issue) === step && <Actions issue={issue} />}
    </section>
  );
}
