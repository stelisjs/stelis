import { XIcon } from "lucide-react";
import type { ChatEntry } from "stelisjs/react";
import { StageEntry } from "../../events/schema.ts";
import type { Issue } from "../../projections/issues.ts";
import { DeleteButton } from "./actions.tsx";
import { ThreadChat } from "./ChatSidebar.tsx";
import { Button } from "./components/ui/button.tsx";
import { IssueCard } from "./IssueCard.tsx";
import { StageCard } from "./StageCard.tsx";
import { StatusLabel } from "./StatusLabel.tsx";
import { useCommands, useStore } from "./store.ts";

function Header({ issue }: { issue: Issue }) {
  const { CloseIssue } = useCommands();
  return (
    <header className="grid gap-1 border-b px-5 pt-2.5 pb-2">
      <div className="flex items-center gap-3">
        <h2 className="min-w-0 flex-1 truncate text-base leading-7 font-semibold">
          {issue.title || "Untitled"}
        </h2>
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

function cardOf(issue: Issue, entry: ChatEntry) {
  if (entry.id === issue.thread?.threadId) {
    return <IssueCard issue={issue} />;
  }
  const stage = StageEntry.safeParse(entry.data).data;
  const step =
    stage?.status === "started"
      ? issue.steps.find(({ stepId }) => stepId === stage.stepId)
      : undefined;
  return step && <StageCard issue={issue} step={step} />;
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
  return (
    <div className="flex h-full flex-col">
      <Header issue={issue} />
      <section aria-label="Issue thread" className="min-h-0 flex-1">
        {issue.thread === undefined ? (
          <div className="h-full overflow-y-auto p-3">
            <IssueCard issue={issue} />
          </div>
        ) : (
          <ThreadChat
            threadId={issue.thread.threadId}
            renderEntry={(entry) => cardOf(issue, entry)}
          />
        )}
      </section>
    </div>
  );
}
