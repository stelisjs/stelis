import {
  HashIcon,
  Maximize2Icon,
  MessageCircleIcon,
  MinusIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";
import type { ChatEntry } from "../core/bots/projections/chat-projection.js";
import type { ChatWindow } from "../core/system/ui/chat-navigation.js";
import type { ChatPlace } from "../core/system/commands/stelis-commands.js";
import {
  ChatPane,
  replyCounts,
  shownEntries,
  usePaneSupport,
  type ChatLabels,
} from "./chat.js";
import { BotFace } from "./chat-notes.js";
import { useChatStatus } from "./chat-status.js";
import {
  ChatStartCard,
  ChatWorkflows,
  type ChatStart,
} from "./chat-workflows.js";
import type { WorkflowRuns } from "../core/workflows/projections/workflows.js";
import {
  profileOf,
  type ChatBotProfile,
  type ChatChannelView,
} from "./dynamic-chat-bots.js";
import { Button } from "./ui/button.js";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "./ui/dialog.js";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover.js";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip.js";
import { cn } from "./ui/utils.js";

export interface DockLabels {
  messages: string;
  openFullChat: string;
  expandChat: string;
  minimizeChat: string;
  closeChat: string;
  openChatNamed: string;
  closeChatNamed: string;
  inChannel: string;
  inThread: string;
  channelMembersHint: string;
  threadMembersHint: string;
  noChats: string;
}

export const dockLabels: DockLabels = {
  messages: "Messages",
  openFullChat: "Open the full chat",
  expandChat: "Expand chat",
  minimizeChat: "Minimize chat",
  closeChat: "Close chat",
  openChatNamed: "Open chat: {title}",
  closeChatNamed: "Close chat: {title}",
  inChannel: "In this channel",
  inThread: "In this thread",
  channelMembersHint: "Mention a bot to ask it something.",
  threadMembersHint: "Mention a bot to ask it about this thread.",
  noChats: "No chats yet.",
};

interface DockProps {
  windows: readonly ChatWindow[];
  channels: readonly ChatChannelView[];
  profiles: ReadonlyMap<string, ChatBotProfile>;
  runs: WorkflowRuns;
  start?: ChatStart;
  labels: ChatLabels;
  onOpen(place: ChatPlace): void;
  onMinimize(place: ChatPlace): void;
  onClose(place: ChatPlace): void;
  onExpand(place?: ChatPlace): void;
}

interface Resolved {
  place: ChatPlace;
  channel: ChatChannelView;
  root?: ChatEntry;
  title: string;
  subtitle: string;
  members: ChatBotProfile[];
}

const NAMES = new Intl.ListFormat("en", { type: "conjunction" });

function resolve(
  place: ChatPlace,
  channels: readonly ChatChannelView[],
  profiles: ReadonlyMap<string, ChatBotProfile>,
): Resolved | undefined {
  const channel = channels.find(({ channelId }) => channelId === place.channel);
  if (channel === undefined) {
    return undefined;
  }
  const members = channel.bots.map((bot) => profileOf(profiles, bot));
  const names = NAMES.format(members.map(({ title }) => title));
  if (place.thread === undefined) {
    return { place, channel, title: channel.name, subtitle: names, members };
  }
  const root = channel.entries.find(
    ({ id, threadId }) => id === place.thread && threadId === undefined,
  );
  return {
    place,
    channel,
    ...(root === undefined ? {} : { root }),
    title: root?.text.split("\n")[0] || channel.name,
    subtitle: `#${channel.name}`,
    members,
  };
}

const FACE =
  "st:flex st:items-center st:justify-center st:rounded-full st:bg-card st:shadow-[0_2px_8px_rgb(0_0_0/0.2)]";

function Faces({ members }: { members: readonly ChatBotProfile[] }) {
  const [first, second] = members;
  if (first === undefined) {
    return (
      <span className={cn(FACE, "st:size-12")}>
        <HashIcon aria-hidden="true" className="st:size-5" />
      </span>
    );
  }
  if (second === undefined) {
    return (
      <span className={cn(FACE, "st:size-12")}>
        <BotFace bot={first.bot} avatar={first.avatar} className="st:size-9" />
      </span>
    );
  }
  return (
    <span className="st:relative st:block st:size-12">
      <span className={cn(FACE, "st:absolute st:top-0 st:right-0 st:size-8")}>
        <BotFace bot={first.bot} avatar={first.avatar} className="st:size-6" />
      </span>
      <span
        className={cn(
          FACE,
          "st:absolute st:bottom-0 st:left-0 st:size-8 st:ring-2 st:ring-card",
        )}
      >
        <BotFace
          bot={second.bot}
          avatar={second.avatar}
          className="st:size-6"
        />
      </span>
    </span>
  );
}

function Members({
  title,
  hint,
  members,
}: {
  title: string;
  hint: string;
  members: readonly ChatBotProfile[];
}) {
  if (members.length === 0) {
    return null;
  }
  return (
    <Dialog>
      <DialogTrigger
        aria-label={`${title}: ${members.map(({ title: name }) => name).join(", ")}`}
        className="st:flex st:items-center st:gap-1 st:rounded-md st:p-0.5 st:outline-none st:focus-visible:ring-2 st:focus-visible:ring-ring/50"
      >
        {members.map(({ bot, avatar }) => (
          <BotFace key={bot} bot={bot} avatar={avatar} />
        ))}
      </DialogTrigger>
      <DialogContent className="st:w-[26rem] st:gap-5 st:p-5 st:text-sm">
        <div className="st:grid st:gap-1">
          <DialogTitle className="st:m-0 st:text-sm">{title}</DialogTitle>
          <p className="st:m-0 st:text-muted-foreground">{hint}</p>
        </div>
        <ul className="st:m-0 st:grid st:list-none st:gap-4 st:p-0">
          {members.map(({ bot, title: name, avatar, description }) => (
            <li key={bot} className="st:flex st:items-start st:gap-3">
              <BotFace bot={bot} avatar={avatar} className="st:size-9" />
              <span className="st:grid st:gap-0.5 st:leading-relaxed">
                <span>
                  {name}{" "}
                  <span className="st:text-muted-foreground">@{bot}</span>
                </span>
                {description === undefined ? null : (
                  <span className="st:text-muted-foreground">
                    {description}
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

function DockConversation({
  chat,
  runs,
  start,
  labels,
  onOpenThread,
}: {
  chat: Resolved;
  runs: WorkflowRuns;
  start?: ChatStart;
  labels: ChatLabels;
  onOpenThread(threadId: string): void;
}) {
  const { channel, place, root } = chat;
  const all = shownEntries(channel.entries);
  const threadId = place.thread;
  const entries =
    threadId === undefined
      ? all.filter((entry) => entry.threadId === undefined)
      : [
          ...(root === undefined ? [] : [root]),
          ...all.filter((entry) => entry.threadId === threadId),
        ];
  const threadRunId =
    threadId === undefined ? undefined : channel.threadRuns?.[threadId];
  const status = useChatStatus(
    channel.channelId,
    threadId === undefined
      ? channel.thinking === true
      : threadRunId !== undefined,
    threadId,
  );
  const {
    sessions,
    runs: terminals,
    watch,
    terminal,
  } = usePaneSupport({
    channelId: channel.channelId,
    visible: true,
    entries,
    statuses: [status],
    labels,
  });
  const [draft, setDraft] = useState("");
  const where = { channelId: channel.channelId, threadId };
  const card =
    start !== undefined &&
    threadId === undefined &&
    start.channelId === channel.channelId ? (
      <ChatStartCard
        start={start}
        workflows={channel.workflows}
        runs={runs}
        disabled={channel.catchingUp}
        labels={labels}
      />
    ) : null;
  return (
    <div className="stelis-chat-embedded">
      <ChatPane
        channelId={channel.channelId}
        threadId={threadId}
        entries={entries}
        status={status}
        workingRunId={
          (threadId === undefined ? channel.terminalRunId : threadRunId) ??
          status.runningRunId
        }
        catchingUp={channel.catchingUp}
        title={chat.title}
        emptyMessage={labels.emptyChannel}
        placeholder={
          threadId === undefined
            ? labels.channelMessage.replace("{channel}", () => channel.name)
            : labels.threadMessage
        }
        labels={labels}
        draft={draft}
        onDraftChange={setDraft}
        sessions={sessions}
        runs={terminals}
        watch={watch}
        authors={chat.members}
        described={channel.workflows}
        subscriptions={channel.subscriptions}
        {...(threadId === undefined
          ? { replies: replyCounts(all), onOpenThread }
          : {})}
        workflows={
          <>
            {card}
            <ChatWorkflows
              place={where}
              workflows={channel.workflows}
              runs={runs}
              disabled={channel.catchingUp}
              labels={labels}
            />
          </>
        }
      />
      {terminal}
    </div>
  );
}

function DockWindow({
  chat,
  runs,
  start,
  labels,
  onOpen,
  onMinimize,
  onClose,
  onExpand,
}: { chat: Resolved } & Omit<DockProps, "windows" | "channels" | "profiles">) {
  const { place, title, subtitle, members } = chat;
  return (
    <section
      aria-label={title}
      className="stelis-chat-window st:pointer-events-auto st:flex st:h-[min(34rem,calc(100dvh-3rem))] st:w-96 st:flex-col st:overflow-hidden st:rounded-t-xl st:border st:border-b-0 st:bg-background st:shadow-[0_0_24px_rgb(0_0_0/0.14)]"
    >
      <header className="st:flex st:h-13 st:shrink-0 st:items-center st:gap-1 st:border-b st:pr-1.5 st:pl-3">
        <span className="st:grid st:min-w-0 st:flex-1 st:leading-tight">
          <strong className="st:truncate st:text-sm st:font-semibold">
            {title}
          </strong>
          <span className="st:truncate st:text-xs st:text-muted-foreground">
            {subtitle}
          </span>
        </span>
        <Members
          title={
            place.thread === undefined ? labels.inChannel : labels.inThread
          }
          hint={
            place.thread === undefined
              ? labels.channelMembersHint
              : labels.threadMembersHint
          }
          members={members}
        />
        <Button
          variant="ghost"
          size="icon-sm"
          type="button"
          aria-label={labels.expandChat}
          title={labels.expandChat}
          onClick={() => onExpand(place)}
        >
          <Maximize2Icon aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          type="button"
          aria-label={labels.minimizeChat}
          title={labels.minimizeChat}
          onClick={() => onMinimize(place)}
        >
          <MinusIcon aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          type="button"
          aria-label={labels.closeChat}
          title={labels.closeChat}
          onClick={() => onClose(place)}
        >
          <XIcon aria-hidden="true" />
        </Button>
      </header>
      <div className="st:min-h-0 st:flex-1">
        <DockConversation
          chat={chat}
          runs={runs}
          {...(start === undefined ? {} : { start })}
          labels={labels}
          onOpenThread={(thread) => onOpen({ channel: place.channel, thread })}
        />
      </div>
    </section>
  );
}

function DockBubble({
  chat,
  labels,
  onOpen,
  onClose,
}: {
  chat: Resolved;
  labels: ChatLabels;
  onOpen(): void;
  onClose(): void;
}) {
  return (
    <div className="st:group/bubble st:relative">
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              aria-label={labels.openChatNamed.replace(
                "{title}",
                () => chat.title,
              )}
              className="st:block st:rounded-full st:outline-none st:focus-visible:ring-3 st:focus-visible:ring-ring/50"
              onClick={onOpen}
            />
          }
        >
          <Faces members={chat.members} />
        </TooltipTrigger>
        <TooltipContent side="left">
          <span className="st:grid st:gap-0.5">
            <span className="st:font-medium">{chat.title}</span>
            <span className="st:opacity-75">{chat.subtitle}</span>
          </span>
        </TooltipContent>
      </Tooltip>
      <button
        type="button"
        aria-label={labels.closeChatNamed.replace("{title}", () => chat.title)}
        className="st:absolute st:-top-1 st:-right-1 st:flex st:size-5 st:items-center st:justify-center st:rounded-full st:border st:bg-card st:opacity-0 st:shadow-sm st:outline-none st:group-hover/bubble:opacity-100 st:focus-visible:opacity-100"
        onClick={onClose}
      >
        <XIcon aria-hidden="true" className="st:size-3" />
      </button>
    </div>
  );
}

function threadsOf(channel: ChatChannelView): ChatPlace[] {
  const replies = replyCounts(channel.entries);
  return channel.entries
    .filter(
      ({ id, threadId }) =>
        threadId === undefined && (replies.get(id) ?? 0) > 0,
    )
    .reverse()
    .map(({ id }) => ({ channel: channel.channelId, thread: id }));
}

function Messages({
  channels,
  profiles,
  labels,
  onOpen,
  onExpand,
}: Pick<
  DockProps,
  "channels" | "profiles" | "labels" | "onOpen" | "onExpand"
>) {
  const [open, setOpen] = useState(false);
  const chats = channels
    .flatMap((channel) => [
      { channel: channel.channelId } as ChatPlace,
      ...threadsOf(channel),
    ])
    .flatMap((place) => {
      const chat = resolve(place, channels, profiles);
      return chat === undefined ? [] : [chat];
    });
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            aria-label={labels.messages}
            className="st:flex st:size-12 st:items-center st:justify-center st:rounded-full st:bg-card st:shadow-[0_2px_12px_rgb(0_0_0/0.18)] st:outline-none st:hover:bg-muted st:focus-visible:ring-3 st:focus-visible:ring-ring/50"
          />
        }
      >
        <MessageCircleIcon aria-hidden="true" className="st:size-5" />
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        sideOffset={8}
        className="st:w-80 st:rounded-xl st:p-0 st:text-sm"
      >
        <header className="st:flex st:items-center st:justify-between st:border-b st:py-2 st:pr-2 st:pl-4">
          <h2 className="st:m-0 st:text-base st:font-semibold">
            {labels.messages}
          </h2>
          <Button
            variant="ghost"
            size="icon-sm"
            type="button"
            aria-label={labels.openFullChat}
            title={labels.openFullChat}
            onClick={() => {
              setOpen(false);
              onExpand();
            }}
          >
            <Maximize2Icon aria-hidden="true" />
          </Button>
        </header>
        {chats.length === 0 ? (
          <p className="st:m-0 st:p-4 st:text-muted-foreground">
            {labels.noChats}
          </p>
        ) : (
          <ul className="st:m-0 st:grid st:list-none st:max-h-[min(28rem,calc(100dvh-8rem))] st:overflow-y-auto st:p-1.5">
            {chats.map((chat) => (
              <li key={`${chat.place.channel}/${chat.place.thread ?? ""}`}>
                <button
                  type="button"
                  className="st:flex st:w-full st:items-center st:gap-3 st:rounded-lg st:p-2 st:text-left st:outline-none st:hover:bg-muted st:focus-visible:bg-muted"
                  onClick={() => {
                    onOpen(chat.place);
                    setOpen(false);
                  }}
                >
                  <Faces members={chat.members} />
                  <span className="st:grid st:min-w-0">
                    <span className="st:truncate st:font-medium">
                      {chat.title}
                    </span>
                    <span className="st:truncate st:text-muted-foreground">
                      {chat.subtitle}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}

export function ChatDock(props: DockProps) {
  const { windows, channels, profiles } = props;
  const resolved = windows.flatMap((window) => {
    const chat = resolve(window, channels, profiles);
    return chat === undefined ? [] : [{ window, chat }];
  });
  return (
    <div className="stelis-chat-dock st:pointer-events-none st:fixed st:right-0 st:bottom-0 st:z-40 st:flex st:items-end">
      <div className="st:flex st:items-end st:gap-3">
        {resolved
          .filter(({ window }) => !window.minimized)
          .map(({ window, chat }) => (
            <DockWindow
              key={`${window.channel}/${window.thread ?? ""}`}
              chat={chat}
              runs={props.runs}
              {...(props.start === undefined ? {} : { start: props.start })}
              labels={props.labels}
              onOpen={props.onOpen}
              onMinimize={props.onMinimize}
              onClose={props.onClose}
              onExpand={props.onExpand}
            />
          ))}
      </div>
      <div className="st:pointer-events-auto st:flex st:w-16 st:flex-col st:items-center st:gap-3 st:pb-3">
        {resolved
          .filter(({ window }) => window.minimized)
          .map(({ window, chat }) => (
            <DockBubble
              key={`${window.channel}/${window.thread ?? ""}`}
              chat={chat}
              labels={props.labels}
              onOpen={() => props.onOpen(window)}
              onClose={() => props.onClose(window)}
            />
          ))}
        <Messages
          channels={channels}
          profiles={profiles}
          labels={props.labels}
          onOpen={props.onOpen}
          onExpand={props.onExpand}
        />
      </div>
    </div>
  );
}
