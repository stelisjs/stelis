import {
  CircleCheckIcon,
  CirclePauseIcon,
  CircleXIcon,
  HourglassIcon,
  InfoIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react";
import type { ChatEntry } from "stelisjs/react";
import { StageEntry, type StageOutcome } from "../../events/schema.ts";
import type { Issue, Step } from "../../projections/issues.ts";
import { DeleteButton } from "./actions.tsx";
import { ChatNote } from "./ChatNote.tsx";
import { ThreadChat } from "./ChatSidebar.tsx";
import { Button } from "./components/ui/button.tsx";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "./components/ui/tabs.tsx";
import { Files } from "./Files.tsx";
import { IssueCard } from "./IssueCard.tsx";
import { StageCard } from "./StageCard.tsx";
import { StatusLine, type Mark, type StatusEvent } from "./StatusLine.tsx";
import { useCommands, useStore } from "./store.ts";

function Header({ issue }: { issue: Issue }) {
  const { CloseIssue } = useCommands();
  return (
    <header className="flex items-center gap-3 px-5 pt-2.5 pb-1">
      <h2 className="flex min-w-0 flex-1 gap-1.5 text-base leading-7 font-semibold">
        <span className="truncate">{issue.title || "Untitled"}</span>{" "}
        <span className="font-normal text-muted-foreground tabular-nums">
          #{issue.issueNum}
        </span>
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
    </header>
  );
}

const OUTCOME: Record<StageOutcome, Mark> = {
  succeeded: { icon: CircleCheckIcon, tone: "text-done" },
  failed: { icon: CircleXIcon, tone: "text-destructive" },
  stopped: { icon: CirclePauseIcon },
  "waiting-approval": { icon: HourglassIcon, tone: "text-attention" },
};

function startedStep(issue: Issue, entry: ChatEntry): Step | undefined {
  const stage = StageEntry.safeParse(entry.data).data;
  return stage?.status === "started"
    ? issue.steps.find(({ stepId }) => stepId === stage.stepId)
    : undefined;
}

function inStageCard(issue: Issue, entry: ChatEntry): boolean {
  return issue.steps.some(({ lines }) =>
    lines.some((line) => line.id === entry.id),
  );
}

function markOf(entry: ChatEntry): Mark | undefined {
  if (entry.tool !== undefined) {
    return entry.tool.status === "failed"
      ? OUTCOME.failed
      : { icon: WrenchIcon };
  }
  if (entry.from === "system") {
    const stage = StageEntry.safeParse(entry.data).data;
    return stage === undefined || stage.status === "started"
      ? { icon: InfoIcon }
      : OUTCOME[stage.status];
  }
  return entry.notice === "session-finished" ? OUTCOME.succeeded : undefined;
}

function statusOf(issue: Issue, entry: ChatEntry): StatusEvent | undefined {
  const { id, text } = entry;
  if (
    text === "" ||
    id === issue.thread?.threadId ||
    startedStep(issue, entry) !== undefined
  ) {
    return undefined;
  }
  const mark = markOf(entry);
  return mark && { id, text, ...mark };
}

function statusRun(
  issue: Issue,
  entries: readonly ChatEntry[],
  from: number,
): StatusEvent[] {
  const events: StatusEvent[] = [];
  for (const entry of entries.slice(from)) {
    const event = statusOf(issue, entry);
    if (event === undefined) {
      break;
    }
    events.push(event);
  }
  return events;
}

function drawn(
  issue: Issue,
  entry: ChatEntry,
  index: number,
  entries: readonly ChatEntry[],
) {
  const { thread } = issue;
  if (thread === undefined) {
    return undefined;
  }
  if (entry.id === thread.threadId) {
    return <IssueCard issue={issue} />;
  }
  const step = startedStep(issue, entry);
  if (step !== undefined) {
    return <StageCard issue={issue} step={step} />;
  }
  if (inStageCard(issue, entry)) {
    return null;
  }
  if (statusOf(issue, entry) !== undefined) {
    const previous = entries[index - 1];
    return previous !== undefined &&
      statusOf(issue, previous) !== undefined ? null : (
      <StatusLine events={statusRun(issue, entries, index)} />
    );
  }
  return entry.from === "user" || entry.from === "bot" ? (
    <ChatNote chatId={thread.chatId} entry={entry} />
  ) : undefined;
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
    <Tabs defaultValue="timeline" className="h-full">
      <Header issue={issue} />
      <TabsList className="px-5">
        <TabsTrigger value="timeline">Timeline</TabsTrigger>
        <TabsTrigger value="files">Files</TabsTrigger>
        <TabsTrigger value="preview">Preview</TabsTrigger>
      </TabsList>
      <TabsContent value="timeline" keepMounted className="min-h-0 flex-1">
        <section aria-label="Issue thread" className="h-full bg-timeline">
          {issue.thread === undefined ? (
            <div className="h-full overflow-y-auto p-3">
              <IssueCard issue={issue} />
            </div>
          ) : (
            <ThreadChat
              threadId={issue.thread.threadId}
              renderEntry={(entry, index, entries) =>
                drawn(issue, entry, index, entries)
              }
            />
          )}
        </section>
      </TabsContent>
      <TabsContent value="files" className="min-h-0 flex-1 overflow-y-auto">
        <Files issue={issue} />
      </TabsContent>
      <TabsContent value="preview" className="min-h-0 flex-1 overflow-y-auto">
        <p className="px-5 py-4 text-muted-foreground">
          The preview is not here yet.
        </p>
      </TabsContent>
    </Tabs>
  );
}
