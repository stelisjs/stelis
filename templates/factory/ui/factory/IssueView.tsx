import { CircleCheckIcon, InfoIcon, XIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { ChatEntry } from "stelisjs/react";
import { StageEntry } from "../../events/schema.ts";
import type { Issue, Step } from "../../projections/issues.ts";
import { activeStep, linesOf } from "../../projections/status.ts";
import { DeleteButton } from "./actions.tsx";
import { ChatNote } from "./ChatNote.tsx";
import { ThreadChat } from "../../shared/ChatSidebar.tsx";
import { Button } from "../../shared/components/ui/button.tsx";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "./components/ui/tabs.tsx";
import { Files } from "./Files.tsx";
import { IssueCard, StartRow, type ScenarioChoice } from "./IssueCard.tsx";
import { RunGroup } from "./RunGroup.tsx";
import { StatusLine, type Mark, type StatusEvent } from "./StatusLine.tsx";
import { StepsBox } from "./StepsBox.tsx";
import { ToolRun } from "./ToolRun.tsx";
import { useCommands, useStore } from "../../shared/store.ts";

function Header({ issue }: { issue: Issue | undefined }) {
  const { CloseIssue } = useCommands();
  return (
    <header className="flex items-center gap-3 px-5 pt-2.5 pb-1">
      <h2 className="flex min-w-0 flex-1 gap-1.5 text-base leading-7 font-semibold">
        {issue === undefined ? (
          <span className="truncate">New issue</span>
        ) : (
          <>
            <span className="truncate">{issue.title || "Untitled"}</span>{" "}
            <span className="font-normal text-muted-foreground tabular-nums">
              #{issue.issueNum}
            </span>
          </>
        )}
      </h2>
      <div className="flex items-center gap-1.5">
        {issue !== undefined && <DeleteButton issueNum={issue.issueNum} />}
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

const stageOf = (entry: ChatEntry) => StageEntry.safeParse(entry.data).data;

function labelsOf(issue: Issue | undefined) {
  if (issue !== undefined && issue.status !== "new") {
    return undefined;
  }
  return {
    send: issue?.title || issue?.prompt ? "Update an issue" : "Write an issue",
  };
}

function writtenBeforeStart(
  issue: Issue,
  entries: readonly ChatEntry[],
  index: number,
): boolean {
  if (issue.status === "new") {
    return false;
  }
  const started = entries.findIndex((entry) => stageOf(entry) !== undefined);
  return started !== -1 && index < started;
}

function startedStep(issue: Issue, entry: ChatEntry): Step | undefined {
  const stage = stageOf(entry);
  return stage?.status === "started"
    ? issue.steps.find(({ stepId }) => stepId === stage.stepId)
    : undefined;
}

function inRunGroup(issue: Issue, entry: ChatEntry): boolean {
  return (
    stageOf(entry) !== undefined ||
    issue.steps.some(({ lines }) => lines.some((line) => line.id === entry.id))
  );
}

const shown = (issue: Issue, step: Step) =>
  linesOf(step).length > 0 || activeStep(issue) === step;

function markOf(entry: ChatEntry): Mark | undefined {
  if (entry.from === "system") {
    return { icon: InfoIcon };
  }
  return entry.notice === "session-finished"
    ? { icon: CircleCheckIcon, tone: "text-done" }
    : undefined;
}

function statusOf(issue: Issue, entry: ChatEntry): StatusEvent | undefined {
  const { id, text } = entry;
  if (
    text === "" ||
    id === issue.thread?.threadId ||
    inRunGroup(issue, entry)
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

function toolRun(entries: readonly ChatEntry[], from: number) {
  const end = entries.findIndex(
    (entry, index) => index >= from && entry.tool === undefined,
  );
  return entries.slice(from, end === -1 ? undefined : end);
}

function drawn(
  issue: Issue,
  card: ReactNode,
  entry: ChatEntry,
  index: number,
  entries: readonly ChatEntry[],
) {
  const { thread } = issue;
  if (thread === undefined) {
    return undefined;
  }
  if (entry.id === thread.threadId) {
    return card;
  }
  if (writtenBeforeStart(issue, entries, index)) {
    return null;
  }
  const step = startedStep(issue, entry);
  if (step !== undefined) {
    return shown(issue, step) ? <RunGroup issue={issue} step={step} /> : null;
  }
  if (inRunGroup(issue, entry)) {
    return null;
  }
  if (entry.tool !== undefined) {
    return entries[index - 1]?.tool !== undefined ? null : (
      <ToolRun tools={toolRun(entries, index)} />
    );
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

function useScenarioChoice(): ScenarioChoice {
  const scenarios = useStore((state) => state.scenarios);
  const [chosen, setChosen] = useState<string>();
  const scenario = scenarios.find(({ id }) => id === chosen) ?? scenarios[0];
  return { scenario: scenario?.id, onScenarioChange: setChosen };
}

function IssueHead({
  issue,
  choice,
}: {
  issue: Issue | undefined;
  choice: ScenarioChoice;
}) {
  return (
    <>
      <IssueCard issue={issue} />
      {(issue === undefined || issue.status === "new") && (
        <StartRow issue={issue} {...choice} />
      )}
    </>
  );
}

export function DraftView() {
  const choice = useScenarioChoice();
  const { WriteDraft } = useCommands();
  return (
    <div className="flex h-full flex-col">
      <Header issue={undefined} />
      <section
        aria-label="Issue thread"
        className="@container flex min-h-0 flex-1 flex-col bg-timeline"
      >
        <div className="p-3">
          <IssueHead issue={undefined} choice={choice} />
        </div>
        <div className="min-h-0 flex-1">
          <ThreadChat
            onSend={async (text) => WriteDraft({ text })}
            labels={labelsOf(undefined)}
            emptyMessage=""
          />
        </div>
      </section>
    </div>
  );
}

export function IssueView({ issueNum }: { issueNum: number }) {
  const issue = useStore((state) => state.issues[issueNum]);
  const choice = useScenarioChoice();
  if (!issue) {
    return (
      <p className="px-5 py-4 text-muted-foreground">
        There is no issue #{issueNum}.
      </p>
    );
  }
  const box =
    issue.status === "new" ? undefined : (
      <StepsBox stages={issue.stages} steps={issue.steps} />
    );
  const card = <IssueHead issue={issue} choice={choice} />;
  return (
    <Tabs defaultValue="timeline" className="h-full">
      <Header issue={issue} />
      <TabsList className="px-5">
        <TabsTrigger value="timeline">Timeline</TabsTrigger>
        <TabsTrigger value="files">Files</TabsTrigger>
        <TabsTrigger value="preview">Preview</TabsTrigger>
      </TabsList>
      <TabsContent value="timeline" keepMounted className="min-h-0 flex-1">
        <section
          aria-label="Issue thread"
          className="@container h-full bg-timeline"
        >
          {issue.thread === undefined ? (
            <div className="flex h-full items-start overflow-y-auto">
              <div className="min-w-0 flex-1 p-3">
                {card}
                {issue.steps
                  .filter((step) => shown(issue, step))
                  .map((step) => (
                    <RunGroup key={step.stepId} issue={issue} step={step} />
                  ))}
              </div>
              {box}
            </div>
          ) : (
            <ThreadChat
              threadId={issue.thread.threadId}
              renderEntry={(entry, index, entries) =>
                drawn(issue, card, entry, index, entries)
              }
              aside={box}
              labels={labelsOf(issue)}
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
