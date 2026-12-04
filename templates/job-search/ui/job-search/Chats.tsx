import {
  MessageCircleIcon,
  MinusIcon,
  PlayIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";
import {
  ChatConversation,
  SendChannelMessage,
  useStelisClient,
} from "stelisjs/react";
import { OpenJobThread } from "../../commands/commands.ts";
import {
  JOB_RESEARCHER,
  JOBS_CHANNEL,
  RESEARCHER,
  SEARCHES_CHANNEL,
  type Chat,
} from "../../events/schema.ts";
import { searchRunOf, workflowOf } from "../../projections/jobSearch.ts";
import { Button } from "./components/ui/button.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "./components/ui/popover.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./components/ui/tooltip.tsx";
import { cn } from "./lib/utils.ts";
import { useCommands, useStore } from "./store.ts";
import {
  BotAvatar,
  entryRenderer,
  JOB_BOTS,
  Members,
  SEARCH_BOTS,
  statusRenderer,
  type Member,
} from "./Thread.tsx";
import { unansweredIn } from "./view.ts";
import { Workflow } from "./Workflow.tsx";

const EMPTY_CHANNEL = (
  <span className="grid gap-1 pt-6 text-center font-sans text-sm text-foreground">
    <span className="font-medium">Nothing here yet</span>
    <span className="text-muted-foreground">
      Tell the researcher what to look for, or press{" "}
      <PlayIcon
        role="img"
        aria-label="play"
        className="inline size-3.5 align-[-0.15em] text-foreground"
      />{" "}
      to run the active searches.
    </span>
  </span>
);

const EMPTY_THREAD = (
  <span className="grid gap-1 pt-6 text-center font-sans text-sm text-foreground">
    <span className="font-medium">Nothing here yet</span>
    <span className="text-muted-foreground">
      Ask about this job, or press{" "}
      <PlayIcon
        role="img"
        aria-label="play"
        className="inline size-3.5 align-[-0.15em] text-foreground"
      />{" "}
      to start the workflow.
    </span>
  </span>
);

function SearchesConversation() {
  const run = useStore(searchRunOf);
  const scenarios = useStore((state) => state.searchScenarios);
  const { RunSearches, StopSearches } = useCommands();
  return (
    <ChatConversation
      bot={RESEARCHER}
      channelId={SEARCHES_CHANNEL}
      emptyMessage={EMPTY_CHANNEL}
      labels={{ message: "Message the researcher" }}
      renderEntry={entryRenderer(run, scenarios)}
      renderStatus={statusRenderer(RESEARCHER)}
      footer={
        <Workflow
          run={run}
          scenarios={scenarios}
          onStart={(only) => RunSearches({ scenarios: only })}
          onStop={() => StopSearches()}
        />
      }
    />
  );
}

function JobConversation({ jobNum }: { jobNum: number }) {
  const thread = useStore((state) => state.jobs[jobNum]?.thread);
  const run = useStore((state) => workflowOf(state, state.jobs[jobNum]));
  const scenarios = useStore((state) => state.scenarios);
  const skipped = useStore((state) => state.skipped[jobNum]);
  const unanswered = useStore((state) => unansweredIn(state, jobNum));
  const { StartWorkflow, StopWorkflow, ToggleScenario } = useCommands();
  const client = useStelisClient();
  const openThread = async (content: string) => {
    const outcome = await client.send(OpenJobThread.create({ jobNum }));
    if (outcome.status !== "done") {
      throw new Error(outcome.reason ?? `Job #${jobNum} has no thread.`);
    }
    const opened = outcome.result as { channelId: string; threadId: string };
    await client.send(SendChannelMessage.create({ ...opened, content }));
  };
  return (
    <ChatConversation
      bot={JOB_RESEARCHER}
      channelId={JOBS_CHANNEL}
      {...(thread === undefined
        ? { onSend: openThread }
        : { threadId: thread.threadId })}
      emptyMessage={EMPTY_THREAD}
      labels={{ threadMessage: "Ask about this job" }}
      renderEntry={entryRenderer(run, scenarios)}
      renderStatus={statusRenderer(JOB_RESEARCHER)}
      footer={
        <Workflow
          run={run}
          scenarios={scenarios}
          skipped={skipped}
          unanswered={unanswered}
          onStart={(only) => StartWorkflow({ jobNum, scenarios: only })}
          onStop={() => StopWorkflow({ jobNum })}
          onToggle={(scenario) => ToggleScenario({ jobNum, scenario })}
        />
      }
    />
  );
}

function useTitle(chat: Chat) {
  const title = useStore((state) =>
    chat === "searches"
      ? "Searches"
      : (state.jobs[chat]?.title ?? state.ads[chat]?.title),
  );
  const company = useStore((state) =>
    chat === "searches"
      ? undefined
      : (state.jobs[chat]?.company ?? state.ads[chat]?.company),
  );
  return {
    title: title ?? `Job #${chat}`,
    subtitle: chat === "searches" ? "Researcher and deduplicator" : company,
    company,
  };
}

const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]!.toUpperCase())
    .join("");

function hueOf(name: string) {
  let hue = 0;
  for (let at = 0; at < name.length; at++) {
    hue = (hue * 31 + name.charCodeAt(at)) % 360;
  }
  return hue;
}

function ChatAvatar({ chat, className }: { chat: Chat; className: string }) {
  const { company = "" } = useTitle(chat);
  const style = "flex shrink-0 items-center justify-center rounded-full";
  if (chat === "searches") {
    return (
      <span
        aria-hidden
        className={cn(style, "bg-foreground text-background", className)}
      >
        <SearchIcon className="size-[45%]" />
      </span>
    );
  }
  return (
    <span
      aria-hidden
      className={cn(style, "font-semibold text-white", className)}
      style={{ background: `oklch(0.6 0.12 ${hueOf(company)})` }}
    >
      {initialsOf(company) || "#"}
    </span>
  );
}

function ChatWindow({ chat }: { chat: Chat }) {
  const { title, subtitle } = useTitle(chat);
  const { MinimizeChat, CloseChat, OpenJob, OpenSearches } = useCommands();
  return (
    <section
      aria-label={`Chat: ${title}`}
      className="pointer-events-auto flex h-[min(34rem,calc(100dvh-3rem))] w-96 flex-col overflow-hidden rounded-t-xl border border-b-0 bg-timeline shadow-[0_0_24px_rgb(0_0_0/0.14)]"
    >
      <header className="flex h-13 shrink-0 items-center gap-1 border-b bg-card pr-1.5 pl-1.5">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-2 rounded-md p-1 text-left outline-none hover:bg-foreground/5 focus-visible:ring-2 focus-visible:ring-ring/50"
          onClick={() =>
            chat === "searches" ? OpenSearches({}) : OpenJob({ jobNum: chat })
          }
        >
          <ChatAvatar chat={chat} className="size-8 text-xs" />
          <span className="grid min-w-0 leading-tight">
            <span className="truncate text-sm font-semibold">{title}</span>
            {subtitle !== undefined && (
              <span className="truncate text-xs text-muted-foreground">
                {subtitle}
              </span>
            )}
          </span>
        </button>
        {chat === "searches" ? (
          <Members
            title="In this channel"
            bots={SEARCH_BOTS}
            hint="The researcher answers what you write here."
          />
        ) : (
          <Members
            title="In this thread"
            bots={JOB_BOTS}
            hint="Mention a bot to ask it about this job."
          />
        )}
        <Button
          variant="ghost"
          size="icon"
          aria-label="Minimize chat"
          onClick={() => MinimizeChat({ chat })}
        >
          <MinusIcon />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Close chat"
          onClick={() => CloseChat({ chat })}
        >
          <XIcon />
        </Button>
      </header>
      <div className="min-h-0 flex-1">
        {chat === "searches" ? (
          <SearchesConversation />
        ) : (
          <JobConversation jobNum={chat} />
        )}
      </div>
    </section>
  );
}

const membersOf = (chat: Chat) =>
  chat === "searches" ? SEARCH_BOTS : JOB_BOTS;

const NAMES = new Intl.ListFormat("en", { type: "conjunction" });

const FACE =
  "flex items-center justify-center rounded-full bg-card shadow-[0_2px_8px_rgb(0_0_0/0.2)]";

function Faces({ members }: { members: Member[] }) {
  const [first, second] = members;
  if (second === undefined) {
    return (
      <span className={cn(FACE, "size-12")}>
        <BotAvatar bot={first!.id} className="size-9" />
      </span>
    );
  }
  return (
    <span className="relative block size-12">
      <span className={cn(FACE, "absolute top-0 right-0 size-8")}>
        <BotAvatar bot={first!.id} className="size-6" />
      </span>
      <span
        className={cn(FACE, "absolute bottom-0 left-0 size-8 ring-2 ring-card")}
      >
        <BotAvatar bot={second.id} className="size-6" />
      </span>
    </span>
  );
}

function ChatBubble({ chat }: { chat: Chat }) {
  const { title } = useTitle(chat);
  const members = membersOf(chat);
  const { OpenChat, CloseChat } = useCommands();
  return (
    <div className="group/bubble relative">
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              aria-label={`Open chat: ${title}`}
              className="block rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              onClick={() => OpenChat({ chat })}
            />
          }
        >
          <Faces members={members} />
        </TooltipTrigger>
        <TooltipContent side="left">
          <span className="grid gap-0.5">
            <span className="font-medium">{title}</span>
            <span className="opacity-75">
              {NAMES.format(members.map(({ name }) => name))}
            </span>
          </span>
        </TooltipContent>
      </Tooltip>
      <button
        type="button"
        aria-label={`Close chat: ${title}`}
        className="absolute -top-1 -right-1 flex size-5 items-center justify-center rounded-full border bg-card opacity-0 shadow-sm outline-none group-hover/bubble:opacity-100 focus-visible:opacity-100"
        onClick={() => CloseChat({ chat })}
      >
        <XIcon className="size-3" />
      </button>
    </div>
  );
}

function ChatListItem({ chat, onOpen }: { chat: Chat; onOpen: () => void }) {
  const { title, subtitle } = useTitle(chat);
  const { OpenChat } = useCommands();
  return (
    <li>
      <button
        type="button"
        className="flex w-full items-center gap-3 rounded-lg p-2 text-left outline-none hover:bg-foreground/5 focus-visible:bg-foreground/5"
        onClick={() => {
          OpenChat({ chat });
          onOpen();
        }}
      >
        <Faces members={membersOf(chat)} />
        <span className="grid min-w-0">
          <span className="truncate font-medium">{title}</span>
          {subtitle !== undefined && (
            <span className="truncate text-muted-foreground">{subtitle}</span>
          )}
        </span>
      </button>
    </li>
  );
}

function Messages() {
  const [open, setOpen] = useState(false);
  const jobs = useStore((state) => state.jobs);
  const chats: Chat[] = [
    "searches",
    ...Object.keys(jobs)
      .map(Number)
      .sort((one, other) => other - one),
  ];
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label="Messages"
            className="flex size-12 items-center justify-center rounded-full bg-card shadow-[0_2px_12px_rgb(0_0_0/0.18)] outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
          />
        }
      >
        <MessageCircleIcon className="size-5" />
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        sideOffset={8}
        className="w-80 gap-0 rounded-xl p-0 text-sm"
      >
        <h2 className="border-b px-4 py-3 text-base font-semibold">Messages</h2>
        <ul className="grid max-h-[min(28rem,calc(100dvh-8rem))] overflow-y-auto p-1.5">
          {chats.map((chat) => (
            <ChatListItem
              key={chat}
              chat={chat}
              onOpen={() => setOpen(false)}
            />
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

export function Chats() {
  const chats = useStore((state) => state.chats);
  return (
    <TooltipProvider>
      <div className="pointer-events-none fixed right-0 bottom-0 z-40 flex items-end">
        <div className="flex items-end gap-3">
          {chats
            .filter(({ minimized }) => !minimized)
            .map(({ chat }) => (
              <ChatWindow key={chat} chat={chat} />
            ))}
        </div>
        <div className="pointer-events-auto flex w-16 flex-col items-center gap-3 pb-3">
          {chats
            .filter(({ minimized }) => minimized)
            .map(({ chat }) => (
              <ChatBubble key={chat} chat={chat} />
            ))}
          <Messages />
        </div>
      </div>
    </TooltipProvider>
  );
}
