import {
  CheckIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  CircleIcon,
  ContrastIcon,
  EllipsisIcon,
  ForwardIcon,
  LoaderCircleIcon,
  MessagesSquareIcon,
  RotateCcwIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ChannelThread } from "../core/bots/projections/channel-fold.js";
import type {
  ChatChannel,
  Chats,
} from "../core/bots/projections/chat-projection.js";
import {
  OpenChannel,
  SetThreadStatus,
} from "../core/system/commands/stelis-commands.js";
import type { ThreadStatus } from "../core/system/events/stelis-events.js";
import {
  ChatPane,
  defaultLabels,
  shownEntries,
  useOpenedChat,
  usePaneSupport,
  useReadCount,
  type ChatBot,
  type ChatLabels,
  type ChatWidgetProps,
  type RenderChatEntry,
} from "./chat.js";
import {
  profileOf,
  projectChannels,
  useBotProfiles,
  type ChatBotProfile,
  type ChatChannelView,
} from "./chat-bots.js";
import { RunRow, RunView, runsFrom, runState } from "./chat-runs.js";
import { ChatBackButton } from "./chat-header-buttons.js";
import { namedMentions } from "./chat-mentions.js";
import { BotFace } from "./chat-notes.js";
import { useShowSystemMessages } from "./chat-preferences.js";
import {
  ChatSidePanel,
  SidePanelShowButton,
  useSidePanel,
} from "./chat-side-panel.js";
import { useChatStatus } from "./chat-status.js";
import { chatStore } from "./chat-store.js";
import { useChats } from "./chats.js";
import { useStelisClient } from "./provider.js";
import { sendForResult } from "./system-requests.js";
import { Button } from "./ui/button.js";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu.js";
import { TooltipProvider } from "./ui/tooltip.js";
import type { ThreadLabels } from "./chat-thread-labels.js";
import { ago, firstLine, useNow } from "./chat-thread-text.js";
import { useWorkflows } from "./chat-workflows.js";
import type { WorkflowRun } from "../core/workflows/projections/workflows.js";

type ThreadState = "working" | "idle" | "resolved";

const STATES: readonly ThreadState[] = ["working", "idle", "resolved"];

const stateOf = (thread: ChannelThread, working: boolean): ThreadState => {
  if (working) {
    return "working";
  }
  return thread.status === "resolved" ? "resolved" : "idle";
};

const stateLabel = (labels: ThreadLabels, state: ThreadState) =>
  ({
    working: labels.threadWorking,
    idle: labels.threadIdle,
    resolved: labels.threadResolved,
  })[state];

function assigned(
  bots: readonly { bot: string; notify: "all" | "mentions" }[],
  thread: ChannelThread,
): string[] {
  const others = bots.filter(
    ({ bot, notify }) => bot !== thread.by || notify === "all",
  );
  return (others.length === 0 ? bots : others).map(({ bot }) => bot);
}

function Faces({
  members,
  size = "st:size-6",
}: {
  members: readonly ChatBotProfile[];
  size?: string;
}) {
  return (
    <span className="stelis-chat-thread-faces" aria-hidden="true">
      {members.slice(0, 3).map(({ bot, avatar }) => (
        <BotFace key={bot} bot={bot} avatar={avatar} className={size} />
      ))}
    </span>
  );
}

function StateMark({ state }: { state: ThreadState }) {
  if (state === "working") {
    return (
      <LoaderCircleIcon
        aria-hidden="true"
        className="st:size-3.5 st:animate-spin st:motion-reduce:animate-none"
      />
    );
  }
  return state === "resolved" ? (
    <CheckIcon aria-hidden="true" className="st:size-3.5" />
  ) : null;
}

type ThreadMark = ThreadState | "waiting";

function ThreadMarkIcon({ mark }: { mark: ThreadMark }) {
  if (mark === "working") {
    return (
      <LoaderCircleIcon className="st:animate-spin st:motion-reduce:animate-none" />
    );
  }
  if (mark === "waiting") {
    return <ContrastIcon />;
  }
  return mark === "resolved" ? <CircleCheckIcon /> : <CircleIcon />;
}

function ThreadFaces({
  channel,
  profiles,
}: {
  channel: ChatChannel | undefined;
  profiles: ReadonlyMap<string, ChatBotProfile>;
}) {
  if (channel?.thread === undefined) {
    return <MessagesSquareIcon aria-hidden="true" className="st:size-4" />;
  }
  return (
    <Faces
      size="st:size-5"
      members={assigned(channel.bots, channel.thread).map((bot) =>
        profileOf(profiles, bot),
      )}
    />
  );
}

export function ThreadNote({
  channelId,
  name,
  forwards = false,
  labels,
  onOpen,
}: {
  channelId: string;
  name: string;
  forwards?: boolean;
  labels: ThreadLabels;
  onOpen?(channelId: string): void;
}) {
  const channel = useChats((chats) =>
    chats.channels.find((each) => each.channelId === channelId),
  );
  const working = useChats((chats) =>
    Object.values(chats.running).includes(channelId),
  );
  const profiles = useBotProfiles();
  const thread = channel?.thread;
  const title = channel?.name ?? name;
  const state = thread === undefined ? undefined : stateOf(thread, working);
  return (
    <div className="stelis-chat-note st:flex">
      <button
        type="button"
        className="stelis-chat-thread-note"
        data-thread={state}
        aria-label={`${forwards ? labels.forwardedTo : labels.openThread}: ${title}`}
        disabled={onOpen === undefined}
        onClick={() => onOpen?.(channelId)}
      >
        {forwards ? (
          <>
            <ForwardIcon aria-hidden="true" className="st:size-4" />
            <span className="st:flex-none">{labels.forwardedTo}</span>
          </>
        ) : (
          <ThreadFaces channel={channel} profiles={profiles} />
        )}
        <span className="st:min-w-0 st:flex-1 st:truncate st:text-left st:text-foreground">
          {title}
        </span>
        {state === undefined ? null : (
          <span className="stelis-chat-thread-state">
            <StateMark state={state} />
            {stateLabel(labels, state)}
          </span>
        )}
        {onOpen === undefined ? null : (
          <ChevronRightIcon aria-hidden="true" className="st:size-4" />
        )}
      </button>
    </div>
  );
}

type Thread = ChatChannelView & { thread: ChannelThread };

export function threadsFrom(
  chats: Chats,
  from: string | undefined,
  catchingUp: boolean,
): Thread[] {
  return projectChannels(chats, catchingUp)
    .filter(
      (channel): channel is Thread =>
        from !== undefined && channel.thread?.from === from,
    )
    .sort(
      (a, b) => (b.lastMessagePosition ?? 0) - (a.lastMessagePosition ?? 0),
    );
}

const READ_PREFIX = "stelis.chat.channel.read";

const arrivedIn = (entries: ChatChannelView["entries"]) =>
  entries.filter(
    ({ from, data }, index) =>
      index > 0 &&
      (from === "bot" || from === "system") &&
      typeof data?.thread !== "string",
  ).length;

function ThreadRow({
  thread,
  profiles,
  labels,
  now,
  onOpen,
}: {
  thread: Thread;
  profiles: ReadonlyMap<string, ChatBotProfile>;
  labels: ChatLabels;
  now: number;
  onOpen(): void;
}) {
  const { channelId, name, entries, lastMessageAt } = thread;
  const shown = shownEntries(entries, useShowSystemMessages());
  const arrived = arrivedIn(shown);
  const unread = Math.max(
    0,
    arrived - useReadCount(`${READ_PREFIX}:${channelId}`, false, arrived),
  );
  const state = stateOf(thread.thread, thread.thinking === true);
  const working = state === "working";
  const mark: ThreadMark = state === "idle" && unread > 0 ? "waiting" : state;
  const members = assigned(thread.subscriptions ?? [], thread.thread).map(
    (bot) => profileOf(profiles, bot),
  );
  const last = shown.findLast(
    (entry) => entry.from === "bot" || entry.from === "user",
  );
  const known = [...profiles.values()];
  const said = stateLabel(labels, state);
  return (
    <Button
      variant="ghost"
      className="stelis-chat-bot-row stelis-chat-thread-row"
      title={name}
      data-unread={unread > 0 ? "" : undefined}
      onClick={onOpen}
    >
      <span
        className="stelis-chat-thread-mark"
        data-mark={mark}
        aria-hidden="true"
      >
        <ThreadMarkIcon mark={mark} />
      </span>
      <span className="stelis-chat-bot-summary">
        <strong>{name}</strong>
        <span className="st:sr-only">
          {unread > 0 ? `${said}, ${unread} ${labels.unread}` : said}
        </span>
        <span
          className={
            working ? "stelis-chat-preview thinking" : "stelis-chat-preview"
          }
        >
          {working
            ? labels.threadAtWork.replace("{bots}", () =>
                members.map(({ title }) => title).join(", "),
              )
            : (thread.thread.summary ??
              namedMentions(firstLine(last?.text ?? ""), known))}
        </span>
      </span>
      <span className="stelis-chat-thread-aside">
        <Faces members={members} size="st:size-5" />
        {lastMessageAt === undefined ? null : (
          <time dateTime={lastMessageAt}>{ago(lastMessageAt, now)}</time>
        )}
      </span>
    </Button>
  );
}

const STATE_OF_RUN: Record<ReturnType<typeof runState>, ThreadState> = {
  pending: "working",
  running: "working",
  waiting: "idle",
  failed: "idle",
  stopped: "resolved",
  skipped: "resolved",
  done: "resolved",
};

function ThreadGroup({
  state,
  runs,
  threads,
  profiles,
  labels,
  now,
  onOpen,
}: {
  state: ThreadState;
  runs: readonly WorkflowRun[];
  threads: readonly Thread[];
  profiles: ReadonlyMap<string, ChatBotProfile>;
  labels: ChatLabels;
  now: number;
  onOpen(channelId: string): void;
}) {
  const [open, setOpen] = useState(state !== "resolved");
  const label = stateLabel(labels, state);
  return (
    <section className="stelis-chat-section" aria-label={label}>
      <Button
        variant="ghost"
        type="button"
        className="stelis-chat-section-toggle"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span className="stelis-chat-section-title">
          {label}
          <span className="stelis-chat-section-count">
            {" "}
            · {runs.length + threads.length}
          </span>
        </span>
        <ChevronRightIcon aria-hidden="true" />
      </Button>
      {open ? (
        <div className="stelis-chat-bots">
          {runs.map((run) => (
            <RunRow
              key={run.workflowRunId}
              run={run}
              profiles={profiles}
              labels={labels}
              now={now}
              onOpen={() => onOpen(run.workflowRunId)}
            />
          ))}
          {threads.map((thread) => (
            <ThreadRow
              key={thread.channelId}
              thread={thread}
              profiles={profiles}
              labels={labels}
              now={now}
              onOpen={() => onOpen(thread.channelId)}
            />
          ))}
        </div>
      ) : null}
    </section>
  );
}

function NoThreads({ labels }: { labels: ThreadLabels }) {
  return (
    <div className="stelis-chat-threads-empty" role="status">
      <span className="stelis-chat-threads-empty-marks" aria-hidden="true">
        <span>
          <LoaderCircleIcon />
        </span>
        <span>
          <MessagesSquareIcon />
        </span>
        <span>
          <CheckIcon />
        </span>
      </span>
      <p>{labels.noThreads}</p>
    </div>
  );
}

function ThreadList({
  runs,
  threads,
  profiles,
  labels,
  onOpen,
}: {
  runs: readonly WorkflowRun[];
  threads: readonly Thread[];
  profiles: ReadonlyMap<string, ChatBotProfile>;
  labels: ChatLabels;
  onOpen(channelId: string): void;
}) {
  const now = useNow();
  if (runs.length + threads.length === 0) {
    return <NoThreads labels={labels} />;
  }
  return (
    <div className="stelis-chat-sections">
      {STATES.map((state) => {
        const inState = threads.filter(
          ({ thread, thinking }) =>
            stateOf(thread, thinking === true) === state,
        );
        const runsInState = runs.filter(
          (run) => STATE_OF_RUN[runState(run)] === state,
        );
        return runsInState.length + inState.length === 0 ? null : (
          <ThreadGroup
            key={state}
            state={state}
            runs={runsInState}
            threads={inState}
            profiles={profiles}
            labels={labels}
            now={now}
            onOpen={onOpen}
          />
        );
      })}
    </div>
  );
}

function ThreadStatusItem({
  channelId,
  status,
  labels,
}: {
  channelId: string;
  status: ThreadStatus;
  labels: ChatLabels;
}) {
  const client = useStelisClient();
  const resolve = status === "resolved";
  return (
    <DropdownMenuItem
      onClick={() =>
        void sendForResult(
          client,
          SetThreadStatus.create({ channelId, status }),
        ).catch(() => {})
      }
    >
      {resolve ? (
        <CheckIcon aria-hidden="true" />
      ) : (
        <RotateCcwIcon aria-hidden="true" />
      )}
      {resolve ? labels.resolveThread : labels.reopenThread}
    </DropdownMenuItem>
  );
}

function ThreadConversation({
  thread,
  profiles,
  labels,
  renderEntry,
  sendError,
  backLabel,
  onBack,
}: {
  thread: Thread;
  profiles: ReadonlyMap<string, ChatBotProfile>;
  labels: ChatLabels;
  renderEntry?: RenderChatEntry;
  sendError?: string;
  backLabel: string;
  onBack(): void;
}) {
  const { channelId, name } = thread;
  const entries = shownEntries(thread.entries, useShowSystemMessages());
  const status = useChatStatus(channelId, thread.thinking === true);
  const { sessions, runs, watch, terminal } = usePaneSupport({
    channelId,
    visible: true,
    entries,
    statuses: [status],
    labels,
  });
  useReadCount(`${READ_PREFIX}:${channelId}`, true, arrivedIn(entries));
  const [draft, setDraft] = useState("");
  const members = thread.bots.map((bot) => profileOf(profiles, bot));
  const state = stateOf(thread.thread, thread.thinking === true);
  return (
    <>
      <header className="stelis-chat-thread-header">
        <ChatBackButton label={backLabel} onClick={onBack} />
        <div className="stelis-chat-thread-heading">
          <strong>{name}</strong>
          <span className="stelis-chat-thread-state" data-thread={state}>
            <StateMark state={state} />
            {stateLabel(labels, state)}
          </span>
        </div>
        <span
          role="img"
          aria-label={members.map(({ title }) => title).join(", ")}
          title={members.map(({ title }) => title).join(", ")}
        >
          <Faces members={members} />
        </span>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                type="button"
                aria-label={labels.threadOptions}
                title={labels.threadOptions}
              />
            }
          >
            <EllipsisIcon aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" aria-label={labels.threadOptions}>
            <ThreadStatusItem
              channelId={channelId}
              status={thread.thread.status === "resolved" ? "open" : "resolved"}
              labels={labels}
            />
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      <div className="stelis-chat-embedded stelis-chat-thread-conversation">
        <ChatPane
          channelId={channelId}
          entries={entries}
          status={status}
          workingRunId={thread.terminalRunId ?? status.runningRunId}
          catchingUp={thread.catchingUp}
          title={name}
          emptyMessage={labels.emptyChannel}
          placeholder={labels.threadMessage}
          labels={labels}
          sendError={sendError}
          draft={draft}
          onDraftChange={setDraft}
          sessions={sessions}
          runs={runs}
          watch={watch}
          authors={members}
          subscriptions={thread.subscriptions}
          topic={thread.topic}
          renderEntry={renderEntry}
        />
        {terminal}
      </div>
    </>
  );
}

function MainConversation({
  bot,
  channelId: projectedChannelId,
  entries: projectedEntries,
  catchingUp,
  thinking = false,
  title = bot,
  avatar,
  emptyMessage = "Message the bot to start a conversation.",
  labels,
  openChat: createChat,
  terminalRunId,
  draft: controlledDraft,
  onDraftChange,
  suggestions,
  sendError,
  renderEntry,
  onOpenThread,
}: ChatBot & {
  labels: ChatLabels;
  renderEntry?: RenderChatEntry;
  onOpenThread(channelId: string): void;
}) {
  const client = useStelisClient();
  const entries = shownEntries(projectedEntries, useShowSystemMessages());
  const [channelId, setOpened] = useOpenedChat(projectedChannelId);
  const [localDraft, setLocalDraft] = useState("");
  const status = useChatStatus(channelId, thinking);
  const { sessions, runs, watch, terminal } = usePaneSupport({
    channelId,
    visible: true,
    entries,
    statuses: [status],
    labels,
  });
  const openChat = async () => {
    const id = createChat
      ? await createChat()
      : (await sendForResult(client, OpenChannel.create({ bot }))).channelId;
    setOpened(id);
    return id;
  };
  return (
    <>
      <ChatPane
        bot={bot}
        directBot={bot}
        authors={[{ bot, title, avatar }]}
        channelId={channelId}
        entries={entries}
        status={status}
        workingRunId={terminalRunId ?? status.runningRunId}
        catchingUp={catchingUp}
        title={title}
        emptyMessage={emptyMessage}
        placeholder={labels.message}
        labels={labels}
        sendError={sendError}
        draft={controlledDraft ?? localDraft}
        onDraftChange={(value) => {
          setLocalDraft(value);
          onDraftChange?.(value);
        }}
        suggestions={suggestions}
        sessions={sessions}
        runs={runs}
        watch={watch}
        openChat={openChat}
        renderEntry={renderEntry}
        onOpenThread={onOpenThread}
      />
      {terminal}
    </>
  );
}

export function ChatThreads({
  renderEntry,
  onShow,
  labels: overrides,
  ...props
}: ChatBot & ChatWidgetProps) {
  const labels = { ...defaultLabels, ...overrides };
  const { bot, channelId, catchingUp, sendError } = props;
  const chats = useChats();
  const profiles = useBotProfiles();
  const view = chatStore.useStore();
  const { ShowChat } = chatStore.useCommands();
  const page = useRef<HTMLElement>(null);
  const panel = useSidePanel(page);
  const threads = threadsFrom(chats, channelId, catchingUp);
  const shown =
    panel.place === "hidden"
      ? undefined
      : threads.find((each) => each.channelId === view.chat.channel);
  const { runs } = useWorkflows(true);
  const listed = runsFrom(runs, chats.channels, channelId);
  const opened = shown?.thread.step?.workflowRunId ?? view.chat.channel;
  const shownRun =
    panel.place === "hidden"
      ? undefined
      : listed.find(({ workflowRunId }) => workflowRunId === opened);
  const open = (thread: string) => {
    panel.show();
    ShowChat({ screen: "chat", channel: thread });
  };
  const shownId = shown?.channelId;
  const reported = useRef<string | undefined>(undefined);
  useEffect(() => {
    const key = shownId ?? channelId ?? "";
    if (catchingUp || reported.current === key) {
      return;
    }
    reported.current = key;
    onShow?.(
      shownId === undefined
        ? { screen: "chat", bot, ...(channelId ? { channelId } : {}) }
        : { screen: "chat", channelId: shownId },
    );
  }, [shownId, channelId, catchingUp, bot, onShow]);
  return (
    <TooltipProvider>
      <main
        ref={page}
        className="stelis-chat-panel stelis-chat-page stelis-chat-threaded"
        aria-label={props.title ?? bot}
        style={panel.style}
      >
        <div className="stelis-chat-threaded-columns" data-side={panel.place}>
          <section
            className="stelis-chat-threaded-main"
            aria-label={props.title ?? bot}
          >
            {panel.place === "hidden" ? (
              <SidePanelShowButton
                label={labels.showPanel}
                focus={panel.focus}
                onClick={() => panel.toggle(true)}
              />
            ) : null}
            <MainConversation
              {...props}
              labels={labels}
              renderEntry={renderEntry}
              onOpenThread={open}
            />
          </section>
          {panel.place === "hidden" ? null : (
            <ChatSidePanel
              labels={labels}
              resizable={panel.place === "beside"}
              focus={panel.focus}
              onHide={() => panel.toggle(false)}
              onResized={panel.resized}
              tabs={[
                {
                  id: "threads",
                  label: labels.threads,
                  icon: <MessagesSquareIcon aria-hidden="true" />,
                  content: (
                    <div className="stelis-chat-threads">
                      {shown === undefined && shownRun !== undefined ? (
                        <RunView
                          key={shownRun.workflowRunId}
                          run={shownRun}
                          labels={labels}
                          onOpen={open}
                          onBack={() => ShowChat({ screen: "chat", bot })}
                        />
                      ) : null}
                      {shown === undefined && shownRun === undefined ? (
                        <ThreadList
                          runs={listed}
                          threads={threads.filter(
                            ({ thread }) => thread.step === undefined,
                          )}
                          profiles={profiles}
                          labels={labels}
                          onOpen={open}
                        />
                      ) : null}
                      {shown === undefined ? null : (
                        <ThreadConversation
                          key={shown.channelId}
                          thread={shown}
                          profiles={profiles}
                          labels={labels}
                          renderEntry={renderEntry}
                          sendError={sendError}
                          backLabel={
                            shownRun === undefined
                              ? labels.allThreads
                              : `${labels.openRun}: ${shownRun.title}`
                          }
                          onBack={() =>
                            shownRun === undefined
                              ? ShowChat({ screen: "chat", bot })
                              : open(shownRun.workflowRunId)
                          }
                        />
                      )}
                    </div>
                  ),
                },
              ]}
            />
          )}
        </div>
      </main>
    </TooltipProvider>
  );
}
