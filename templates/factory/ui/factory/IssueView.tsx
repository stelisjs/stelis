import { cn } from "cn";
import { XIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Merge } from "../../commands/commands.ts";
import type { Issue } from "../../projections/issues.ts";
import {
  awaitedApproval,
  labelOf,
  latestStep,
} from "../../projections/status.ts";
import {
  ApproveButton,
  DeleteButton,
  OpenInVsCodeButton,
  RejectButton,
  RunStageButton,
} from "./actions.tsx";
import { ApprovalPage } from "./ApprovalPage.tsx";
import { ThreadChat } from "./ChatSidebar.tsx";
import { Button } from "./components/ui/button.tsx";
import { NewIssuePage, StartButton, useNewIssue } from "./NewIssuePage.tsx";
import { Output } from "./Output.tsx";
import { ISSUE_TAB } from "./state.ts";
import { StatusLabel } from "./StatusLabel.tsx";
import { SessionPage, StepPage } from "./StepPage.tsx";
import { useCommands, useStore } from "./store.ts";
import { DOT, type Shade } from "./view.ts";

function Header({ issue, actions }: { issue: Issue; actions: ReactNode }) {
  const { CloseIssue } = useCommands();
  return (
    <header className="@container grid gap-1 px-5 pt-2.5 pb-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="min-w-0 flex-1 truncate text-base leading-7 font-semibold">
          {issue.title || "Untitled"}
        </h2>
        <div className="order-last flex w-full flex-wrap items-center justify-end gap-1.5 empty:hidden @xl:order-none @xl:w-auto">
          {actions}
        </div>
        <div className="flex items-center gap-1.5">
          <DeleteButton issueNum={issue.issueNum} />
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Close"
            onClick={() => CloseIssue()}
          >
            <XIcon />
          </Button>
        </div>
      </div>
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className="tabular-nums">#{issue.issueNum}</span>
        <StatusLabel issue={issue} />
      </div>
    </header>
  );
}

function StageActions({ issue }: { issue: Issue }) {
  const { issueNum, status } = issue;
  if (status === "waiting-approval") {
    return (
      <>
        {issue.worktree !== undefined && (
          <OpenInVsCodeButton issueNum={issueNum} />
        )}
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

function StepButton({
  label,
  shade,
  open,
  disabled,
  onClick,
}: {
  label: string;
  shade: Shade;
  open: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-current={open ? "step" : undefined}
      disabled={disabled}
      className={cn(
        "flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-xs hover:bg-muted disabled:pointer-events-none disabled:text-muted-foreground",
        open && "bg-muted font-medium",
      )}
      onClick={onClick}
    >
      <span className={cn("size-2 rounded-full", DOT[shade])} />
      {label}
    </button>
  );
}

function Steps({ issue }: { issue: Issue }) {
  const tab = useStore((state) => state.tab);
  const { OpenIssue } = useCommands();
  const { issueNum } = issue;
  const stages = [
    ...new Set([...issue.stages, ...issue.steps.map(({ stage }) => stage)]),
  ];
  return (
    <nav
      aria-label="Steps"
      className="flex shrink-0 items-center gap-0.5 overflow-x-auto border-b px-3 pb-2"
    >
      <StepButton
        label="Issue"
        shade={issue.stages.length > 0 ? "done" : "pending"}
        open={tab === ISSUE_TAB}
        onClick={() => OpenIssue({ issueNum, text: true })}
      />
      {stages.map((stage) => {
        const step = latestStep(issue, stage);
        const approval = stage === Merge.name && awaitedApproval(issue);
        return (
          <StepButton
            key={stage}
            label={labelOf(stage)}
            shade={step?.status ?? "pending"}
            open={tab === stage}
            disabled={step === undefined && !approval}
            onClick={() =>
              OpenIssue(
                step === undefined
                  ? { issueNum }
                  : { issueNum, stepId: step.stepId },
              )
            }
          />
        );
      })}
    </nav>
  );
}

function IssueText({ issue }: { issue: Issue }) {
  return (
    <div className="grid gap-4">
      <p className="whitespace-pre-wrap">{issue.prompt}</p>
      {issue.plan && (
        <section className="grid gap-2">
          <h3 className="font-medium">Plan</h3>
          <Output text={issue.plan} className="max-h-none font-sans text-sm" />
        </section>
      )}
    </div>
  );
}

function MergedPage({ issue }: { issue: Issue }) {
  const sha = latestStep(issue, Merge.name)?.sha;
  return (
    <section className="grid gap-1">
      <h2 className="text-base font-semibold">Merged</h2>
      {sha && (
        <p className="text-muted-foreground">
          Merged at commit {sha.slice(0, 10)}.
        </p>
      )}
    </section>
  );
}

function Body({ issue }: { issue: Issue }) {
  const tab = useStore((state) => state.tab);
  const stepId = useStore((state) => state.stepId);
  const session = useStore((state) => state.session);
  if (tab === undefined || tab === ISSUE_TAB) {
    return <IssueText issue={issue} />;
  }
  if (tab === Merge.name) {
    const approval = awaitedApproval(issue);
    if (approval) {
      return <ApprovalPage issue={issue} approval={approval} />;
    }
    if (issue.status === "merged") {
      return <MergedPage issue={issue} />;
    }
  }
  const named = issue.steps.find((each) => each.stepId === stepId);
  const step = named ?? latestStep(issue, tab);
  if (step === undefined) {
    return null;
  }
  return session && step === named ? (
    <SessionPage issue={issue} step={step} />
  ) : (
    <StepPage issue={issue} step={step} />
  );
}

function Frame({
  issue,
  actions,
  children,
}: {
  issue: Issue;
  actions: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex h-full flex-col">
      <Header issue={issue} actions={actions} />
      <Steps issue={issue} />
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-5 py-4">
        {children}
      </div>
      {issue.thread && (
        <section
          aria-label="Issue thread"
          className="h-2/5 min-h-48 shrink-0 border-t"
        >
          <ThreadChat threadId={issue.thread.threadId} />
        </section>
      )}
    </div>
  );
}

function NewIssueView({ issue }: { issue: Issue }) {
  const draft = useNewIssue(issue);
  return (
    <Frame issue={issue} actions={<StartButton draft={draft} />}>
      <NewIssuePage draft={draft} />
    </Frame>
  );
}

export function IssueView({ issueNum }: { issueNum: number }) {
  const issue = useStore((state) => state.issues[issueNum]);
  if (!issue) {
    return (
      <p className="px-5 py-4 text-muted-foreground">
        There is no issue #{issueNum}.
      </p>
    );
  }
  if (issue.status === "new") {
    return <NewIssueView issue={issue} />;
  }
  return (
    <Frame issue={issue} actions={<StageActions issue={issue} />}>
      <Body issue={issue} />
    </Frame>
  );
}
