import { cn } from "cn";
import { XIcon } from "lucide-react";
import { Merge } from "../../commands/commands.ts";
import type { Issue } from "../../projections/issues.ts";
import {
  awaitedApproval,
  labelOf,
  latestStep,
} from "../../projections/status.ts";
import { DeleteButton } from "./actions.tsx";
import { ApprovalPage } from "./ApprovalPage.tsx";
import { ThreadChat } from "./ChatSidebar.tsx";
import { Button } from "./components/ui/button.tsx";
import { NewIssuePage } from "./NewIssuePage.tsx";
import { Output } from "./Output.tsx";
import { ISSUE_TAB } from "./state.ts";
import { SessionPage, StepPage } from "./StepPage.tsx";
import { useCommands, useStore } from "./store.ts";
import { DOT, type Shade } from "./view.ts";

function Header({ issue }: { issue: Issue }) {
  const { CloseIssue } = useCommands();
  return (
    <header className="flex items-center gap-2 border-b py-1 pr-1.5 pl-3">
      <span className="text-muted-foreground tabular-nums">
        #{issue.issueNum}
      </span>
      <h2 className="min-w-0 flex-1 truncate font-semibold">
        {issue.title || "Untitled"}
      </h2>
      <DeleteButton issueNum={issue.issueNum} />
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Close"
        onClick={() => CloseIssue()}
      >
        <XIcon />
      </Button>
    </header>
  );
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
      className="flex items-center gap-0.5 overflow-x-auto border-b px-1.5 py-1"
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
      <h2 className="text-lg font-semibold">{issue.title || "Untitled"}</h2>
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
      <h2 className="text-lg font-semibold">Merged</h2>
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
  if (issue.status === "new") {
    return <NewIssuePage issue={issue} />;
  }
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

export function IssueView({ issueNum }: { issueNum: number }) {
  const issue = useStore((state) => state.issues[issueNum]);
  if (!issue) {
    return (
      <p className="p-3 text-muted-foreground">
        There is no issue #{issueNum}.
      </p>
    );
  }
  return (
    <div className="flex h-full flex-col">
      <Header issue={issue} />
      <div className="flex min-h-0 flex-1">
        {issue.thread && (
          <section aria-label="Issue thread" className="w-80 shrink-0 border-r">
            <ThreadChat threadId={issue.thread.threadId} />
          </section>
        )}
        <section aria-label="Stages" className="flex min-w-0 flex-1 flex-col">
          <Steps issue={issue} />
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-3">
            <Body issue={issue} />
          </div>
        </section>
      </div>
    </div>
  );
}
