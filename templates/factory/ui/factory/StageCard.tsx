import {
  FlaskConicalIcon,
  FolderGit2Icon,
  GitCommitHorizontalIcon,
  GitMergeIcon,
  HammerIcon,
  ListChecksIcon,
  LoaderIcon,
  PaintbrushIcon,
  PlayIcon,
  ScanSearchIcon,
  SearchCheckIcon,
  SparklesIcon,
  TerminalIcon,
  XIcon,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  SessionTerminal,
  useStelisClient,
  type StepLine,
  type TerminalRun,
} from "stelisjs/react";
import { Plan } from "../../commands/commands.ts";
import type { StageName } from "../../events/schema.ts";
import type { Issue, Step } from "../../projections/issues.ts";
import {
  activeStep,
  awaitedApproval,
  labelOf,
  latestStep,
} from "../../projections/status.ts";
import { ApproveButton, RejectButton, RunStageButton } from "./actions.tsx";
import { Card } from "./Card.tsx";
import { Button } from "./components/ui/button.tsx";
import { Output } from "./Output.tsx";
import { StepTrace } from "./StepTrace.tsx";
import { useCommands, useStore } from "./store.ts";
import { DOT, duration, STATUS_DOT, timeOf } from "./view.ts";

const ICON: Record<StageName, LucideIcon> = {
  Setup: FolderGit2Icon,
  Plan: ListChecksIcon,
  Implement: HammerIcon,
  Simplify: SparklesIcon,
  Review: SearchCheckIcon,
  Format: PaintbrushIcon,
  Lint: ScanSearchIcon,
  Test: FlaskConicalIcon,
  Commit: GitCommitHorizontalIcon,
  Merge: GitMergeIcon,
};

interface StageProps {
  issue: Issue;
  step: Step;
}

function Actions({ issue }: { issue: Issue }) {
  const { issueNum, status } = issue;
  if (status === "waiting-approval") {
    return (
      <>
        <RejectButton issue={issue} />
        <ApproveButton issueNum={issueNum} />
      </>
    );
  }
  if (status === "failed" || status === "stopped") {
    return <RunStageButton issue={issue} />;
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

function OpenSession({ issue, step }: StageProps) {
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
        {runId && !live && step.status !== "running" && (
          <ReopenButton runId={runId} />
        )}
      </div>
      <div className="flex h-[60vh] flex-col overflow-hidden rounded-lg bg-[#282c34] p-1.5 [&_.xterm]:h-full [&>.terminal]:min-h-0 [&>.terminal]:flex-1">
        {runId && terminal && <SessionTerminal runId={runId} running={live} />}
      </div>
    </div>
  );
}

function Session({ issue, step }: StageProps) {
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

function linesOf(step: Step): StepLine[] {
  const { lines, output, status, stepId } = step;
  const stageFailed =
    status === "failed" &&
    output !== undefined &&
    !lines.some((line) => line.status === "failed");
  return stageFailed
    ? [...lines, { id: stepId, kind: "command", status: "failed", output }]
    : lines;
}

export function StageCard({ issue, step }: StageProps) {
  const named = useStore((state) => state.stepId === step.stepId);
  const { stage, startedAt, endedAt } = step;
  const active = activeStep(issue) === step;
  const approval = awaitedApproval(issue) === step;
  const plan = latestStep(issue, Plan.name) === step ? issue.plan : undefined;
  return (
    <Card
      label={labelOf(stage)}
      icon={ICON[stage]}
      dot={approval ? STATUS_DOT["waiting-approval"] : DOT[step.status]}
      status={approval ? "waiting for your approval" : step.status}
      at={startedAt}
      took={endedAt && duration(startedAt, endedAt)}
      actions={active && <Actions issue={issue} />}
      defaultOpen={active || named}
    >
      <p className="text-muted-foreground">
        started {timeOf(startedAt)}
        {endedAt && `, ended ${timeOf(endedAt)}`}
        {step.sha && ` · ${step.sha.slice(0, 10)}`}
      </p>
      {step.sessionId !== undefined && <Session issue={issue} step={step} />}
      {step.prompt && (
        <Output text={step.prompt} className="font-sans text-sm" />
      )}
      {step.message && step.message !== plan && (
        <Output text={step.message} className="font-sans text-sm" />
      )}
      <StepTrace lines={linesOf(step)} />
      {plan && (
        <section className="grid gap-2">
          <h3 className="font-medium">Plan</h3>
          <Output text={plan} className="max-h-none font-sans text-sm" />
        </section>
      )}
    </Card>
  );
}
