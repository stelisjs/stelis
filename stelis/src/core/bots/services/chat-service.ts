import { uuidv7 } from "uuidv7";
import type { z } from "zod";
import { AttachmentUrls } from "./attachment-urls.js";
import type {
  AttachmentSource,
  AttachmentStore,
} from "../ports/attachments.js";
import { reason } from "../../../shared/reason.js";
import type { Attachment } from "../definitions/attachment.js";
import type { Envelope } from "../../eventsourcing/definitions/event.js";
import type { GetState } from "../../eventsourcing/definitions/projection.js";
import type {
  AppendOptions,
  EventLog,
} from "../../eventsourcing/services/event-log.js";
import type { Queries } from "../../eventsourcing/services/queries.js";
import {
  sendTool,
  type BotToolResult,
  type CommandRouter,
} from "../../eventsourcing/services/send-command.js";
import type { Emit } from "../../runs/definitions/reaction.js";
import {
  BotsHostedElsewhere,
  ChannelNotPublic,
  ChannelNotReady,
  NotABotSession,
  NotSubscribed,
  ThreadRefused,
  UnknownBot,
  UnknownAttachment,
  UnknownChannel,
  UnknownMessage,
  UnknownTool,
  UploadRefused,
} from "../errors/bot-errors.js";
import { isTerminal, type RunState } from "../../runs/projections/run-fold.js";
import {
  ChannelJoined,
  ChannelLeft,
  ChannelMessageReceived,
  ChannelMessageSent,
  ChannelOpened,
  ChannelSessionReset,
  ChannelSystemMessagePosted,
  ChannelToolFinished,
  ChannelToolStarted,
  ChannelTopicSet,
  ThreadStatusSet,
  type Subscription,
  type ThreadStatus,
} from "../../system/events/stelis-events.js";
import {
  ForwardMessages,
  ListBotTriggers,
  OpenThread,
  RemoveBotTrigger,
  SendBotReply,
  SetBotTrigger,
  SetSubscription,
  SetThreadStatus,
  type WorkInThread,
} from "../../system/commands/stelis-commands.js";
import type {
  BotTriggerSpec,
  TriggerToolName,
} from "../definitions/bot-trigger.js";
import { BOT_SESSION_RUN_TYPE } from "../../system/definitions/stelis-runs.js";
import {
  botOrigin,
  parseMentions,
  toolName as nameOfTool,
  USER_AUTHOR,
  type BotChannelMessage,
  type BotDef,
  type BotTool,
  type ChannelMessage,
  type ThreadToolName,
} from "../definitions/bot.js";
import type { ChannelBoard } from "./channel-board.js";
import type {
  ChannelState,
  ChannelThread,
} from "../projections/channel-fold.js";
import type { RunningSession } from "./bot-session-host.js";
import { BotError } from "../errors/bot-errors.js";
import type { BotInstance, BotRegistry } from "./bot-registry.js";

type SessionStatus = ReturnType<ChatSessions["status"]>;

export interface ChatRuns {
  get(runId: string): RunState | undefined;
  all(): RunState[];
  onChange(listener: () => void): () => void;
}

export interface ChatSessions {
  received(
    bot: string,
    message: ChannelMessage,
    ...more: ChannelMessage[]
  ): void;
  stopSession(channelId: string): boolean;
  done(runId: string): boolean;
  status(channelId: string): {
    running?: string;
    queued: number;
    queuedMessageIds?: string[];
    activity?: string;
  };
  activity(runId: string, text: string | undefined): boolean;
  session(runId: string): RunningSession | undefined;
  onChange(listener: () => void): () => void;
}

export interface ChatServiceOptions {
  attachments: AttachmentStore;
  attachmentUrls?: AttachmentUrls;
  log: EventLog;
  board: ChannelBoard;
  bots: BotRegistry;
  /** Without it, the bots run in another process and a channel's status comes from `runBoard`. */
  sessions?: ChatSessions;
  runBoard: ChatRuns;
  router?: CommandRouter;
  queries?: Queries;
  warn?: (message: string) => void;
  foldTimeoutMs?: number;
  sessionFinishedDelayMs?: number;
}

export interface ChatUpload {
  /** Read once every file is written: a multipart body may carry it after the files. */
  readonly content: string;
  readonly files: AsyncIterable<AttachmentSource>;
}

export type ChannelStatus = "idle" | "running";

export interface ChannelSummary {
  channelId: string;
  name: string;
  bots: Subscription[];
  public?: true;
  thread?: ChannelThread;
  openedAt: string;
  status: ChannelStatus;
  running?: string;
  /** What the running bot reports it is doing, such as the tool it is calling. */
  activity?: string;
  queued: number;
  queuedMessageIds: string[];
  messages: number;
  lastMessageId?: string;
}

export interface ChannelReceiveOptions {
  attachments?: Attachment[];
  emit?: Emit;
  replyTo?: string;
}

export interface ChannelWaitOptions {
  after?: string;
  authorId?: string;
  status?: ChannelStatus;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export type ChannelWaitResult =
  | { message: ChannelMessage }
  | { status: ChannelStatus; running?: string }
  | { pending: true };

export interface BotChannelView {
  channelId: string;
  name: string;
  public: boolean;
  joined: boolean;
  bots: Subscription[];
  topic?: string;
  thread?: ChannelThread;
  lastMessageAt?: string;
}

/** The bot session a run is, wherever it runs. */
export interface BotSessionOf {
  bot: string;
  channelId: string;
  lastMessageId?: string;
}

export const MAX_MESSAGES_PAGE = 100;

const DEFAULT_FOLD_TIMEOUT_MS = 5_000;
const DEFAULT_SESSION_FINISHED_DELAY_MS = 5_000;
const GREETING =
  "You were just created. Introduce yourself: tell the user what you do or, if you have no profile yet, ask them what you are for.";
export class ChatService {
  readonly #attachments: AttachmentStore;
  readonly #attachmentUrls: AttachmentUrls;
  readonly #bots: BotRegistry;
  readonly #log: EventLog;
  readonly #board: ChannelBoard;
  readonly #sessions: ChatSessions | undefined;
  readonly #runBoard: ChatRuns;
  readonly #router: CommandRouter | undefined;
  readonly #queries: Queries | undefined;
  readonly #warn: (message: string) => void;
  readonly #foldTimeoutMs: number;
  readonly #sessionFinishedDelayMs: number;
  readonly #pendingNotices = new Map<string, ReturnType<typeof setTimeout>>();
  #unsubscribe: (() => void) | undefined;

  constructor(options: ChatServiceOptions) {
    this.#attachments = options.attachments;
    this.#attachmentUrls =
      options.attachmentUrls ?? new AttachmentUrls(options.attachments);
    this.#bots = options.bots;
    this.#log = options.log;
    this.#board = options.board;
    this.#sessions = options.sessions;
    this.#runBoard = options.runBoard;
    this.#router = options.router;
    this.#queries = options.queries;
    this.#warn = options.warn ?? (() => {});
    this.#foldTimeoutMs = options.foldTimeoutMs ?? DEFAULT_FOLD_TIMEOUT_MS;
    this.#sessionFinishedDelayMs =
      options.sessionFinishedDelayMs ?? DEFAULT_SESSION_FINISHED_DELAY_MS;
  }

  bots(): BotDef[] {
    return this.#bots.all();
  }

  botTemplates() {
    return this.#bots.templates();
  }

  botInstance(id: string): BotInstance | undefined {
    return this.#bots.instance(id);
  }

  updateBot(id: string, input: unknown, emit: Emit): Promise<BotInstance> {
    return this.#bots.update(id, input, emit);
  }

  async createBot(
    input: unknown,
    ctx: { emit: Emit; getState: GetState },
  ): Promise<BotInstance> {
    const instance = await this.#bots.create(input, ctx);
    try {
      await this.postSystemForBot(instance.id, GREETING, {
        mentions: [instance.id],
        emit: ctx.emit,
      });
    } catch (error) {
      this.#warn(
        `Bot "${instance.name}" was not asked to introduce itself: ${reason(error)}`,
      );
    }
    return instance;
  }

  async writeBotProfile(
    runId: string | undefined,
    profile: string,
    emit: Emit,
  ): Promise<BotInstance> {
    if (runId === undefined) {
      throw new Error("Only a bot's session writes its profile.");
    }
    const { bot } = this.sessionOf(runId);
    const instance = this.#bots.instance(bot);
    if (instance === undefined) {
      throw new BotError("unknown_bot", `Bot "${bot}" does not exist.`);
    }
    return this.#bots.update(bot, { ...instance, prompt: profile }, emit);
  }

  previewBot(input: unknown) {
    return this.#bots.preview(input);
  }

  #bot(id: string, config?: Record<string, unknown>): BotDef | undefined {
    return this.#bots.get(id, config);
  }

  /** Notifies bots of each new message. */
  async start(): Promise<void> {
    if (this.#unsubscribe) {
      throw new Error("ChatService is already started.");
    }
    const sessions = this.#hosted();
    this.#unsubscribe = this.#board.onEvent((event) => {
      if (
        !ChannelMessageReceived.is(event) &&
        !ChannelMessageSent.is(event) &&
        !ChannelSystemMessagePosted.is(event)
      ) {
        return;
      }
      const message = this.#board.message(event.payload.messageId);
      if (message === undefined) {
        return;
      }
      const { messageId, forwarded } = message;
      if (forwarded !== undefined && forwarded.last !== messageId) {
        return;
      }
      const together = (
        this.#board.get(message.channelId)?.messages ?? []
      ).filter(
        (each) =>
          each.forwarded?.last === messageId && each.messageId !== messageId,
      );
      const [first = message, ...more] = [...together, message];
      for (const bot of this.#notified(first, ...more)) {
        sessions.received(bot, first, ...more);
      }
    });
  }

  #notified(first: ChannelMessage, ...more: ChannelMessage[]): string[] {
    const channel = this.#board.get(first.channelId);
    const opensThread =
      channel?.thread !== undefined &&
      channel.messages[0]?.messageId === first.messageId;
    const named = (bot: string) =>
      [first, ...more].some(
        ({ mentions, forwarded }) =>
          mentions.includes(bot) && forwarded?.by !== bot,
      );
    return (channel?.bots ?? [])
      .filter(({ bot, notify }) =>
        opensThread || first.forwarded !== undefined
          ? notify === "all" || named(bot)
          : bot !== first.authorId &&
            ((first.authorId === USER_AUTHOR && notify === "all") ||
              named(bot)),
      )
      .map(({ bot }) => bot);
  }

  #hosted(): ChatSessions {
    if (this.#sessions === undefined) {
      throw new BotsHostedElsewhere();
    }
    return this.#sessions;
  }

  #status(channelId: string): SessionStatus {
    if (this.#sessions !== undefined) {
      return this.#sessions.status(channelId);
    }
    const running = this.#runBoard
      .all()
      .findLast(
        (run) =>
          run.runType === BOT_SESSION_RUN_TYPE &&
          run.tags["channelId"] === channelId &&
          !isTerminal(run.status),
      );
    return {
      ...(running === undefined ? {} : { running: running.runId }),
      queued: 0,
    };
  }

  #onChange(listener: () => void): () => void {
    return (this.#sessions ?? this.#runBoard).onChange(listener);
  }

  stop(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
    for (const timer of this.#pendingNotices.values()) {
      clearTimeout(timer);
    }
    this.#pendingNotices.clear();
  }

  /** Opens a direct message with the bot. Without `emit`, its events are appended as the bot's own. */
  async open(botId: string, emit?: Emit): Promise<{ channelId: string }> {
    const bot = this.#bot(botId);
    if (bot === undefined) {
      throw new UnknownBot(botId);
    }
    const channel = await this.#openChannel(bot, emit);
    return { channelId: channel.channelId };
  }

  async createChannel(
    name: string,
    bots: readonly Subscription[],
    emit: Emit,
    {
      channelId = uuidv7(),
      public: open,
      topic,
    }: { channelId?: string; public?: true; topic?: string } = {},
  ): Promise<{ channelId: string }> {
    if (this.#board.get(channelId) !== undefined) {
      return { channelId };
    }
    this.#subscribable(name, bots);
    await emit(
      ChannelOpened.create({
        channelId,
        name,
        bots: bots.map(({ bot, notify }) => ({ bot, notify })),
        ...(open ? { public: true } : {}),
        ...(topic ? { topic } : {}),
      }),
      { correlationId: channelId },
    );
    await this.#folded(() => this.#board.get(channelId) !== undefined);
    return { channelId };
  }

  #subscribable(name: string, bots: readonly Subscription[]): void {
    const ids = bots.map(({ bot }) => bot);
    const twice = ids.find((id, index) => ids.indexOf(id) !== index);
    if (twice !== undefined) {
      throw new Error(`Channel "${name}" subscribes bot "${twice}" twice.`);
    }
    const unknown = ids.find((id) => this.#bot(id) === undefined);
    if (unknown !== undefined) {
      throw new UnknownBot(unknown);
    }
  }

  /**
   * Opens a thread from the channel of the bot session `runId`, which starts with the user's
   * messages `forward` from there and then `message`. The bot that opens it is in it, notified when
   * mentioned unless `bots` says otherwise.
   */
  async openThread(
    runId: string | undefined,
    {
      name,
      forward = [],
      message,
      bots,
    }: {
      name: string;
      forward?: readonly string[];
      message?: string;
      bots: readonly Subscription[];
    },
    emit: Emit,
  ): Promise<{ channelId: string }> {
    if (runId === undefined) {
      throw new ThreadRefused("Only a bot's session opens a thread.");
    }
    const session = this.sessionOf(runId);
    if (this.#channel(session.channelId).thread !== undefined) {
      throw new ThreadRefused("A thread opens no thread of its own.");
    }
    if (forward.length === 0 && message === undefined) {
      throw new ThreadRefused(
        "A thread starts with the user's messages, a message of yours or both.",
      );
    }
    this.#subscribable(name, bots);
    const messages = this.#forwardable(forward, session.channelId);
    const subscriptions = bots.some(({ bot }) => bot === session.bot)
      ? bots
      : [...bots, { bot: session.bot, notify: "mentions" as const }];
    const channelId = uuidv7();
    await emit(
      ChannelOpened.create({
        channelId,
        name,
        bots: subscriptions.map(({ bot, notify }) => ({ bot, notify })),
        thread: { from: session.channelId, by: session.bot },
      }),
      { correlationId: channelId },
    );
    await this.#folded(() => this.#board.get(channelId) !== undefined);
    await this.#handOver(channelId, session.bot, messages, message, emit);
    return { channelId };
  }

  /** Opens the thread `channelId` of a workflow's step, in which its bot works with the settings `config`. */
  async workInThread(
    channelId: string,
    {
      from,
      by,
      bot,
      name,
      forward = [],
      message,
      config,
      workflowRunId,
    }: z.output<typeof WorkInThread.schema>,
    emit: Emit,
  ): Promise<{ channelId: string }> {
    if (workflowRunId === undefined) {
      throw new ThreadRefused(
        "Only a workflow's stage is worked on like this.",
      );
    }
    if (this.#board.get(channelId) === undefined) {
      const bots: Subscription[] = [
        { bot, notify: "all" },
        ...(bot === by ? [] : [{ bot: by, notify: "mentions" as const }]),
      ];
      this.#subscribable(name, bots);
      this.#bot(bot, config);
      this.#forwardable(forward, from);
      await emit(
        ChannelOpened.create({
          channelId,
          name,
          bots,
          thread: {
            from,
            by,
            step: {
              workflowRunId,
              bot,
              ...(config === undefined ? {} : { config }),
            },
          },
        }),
        { correlationId: channelId },
      );
      await this.#folded(() => this.#board.get(channelId) !== undefined);
    }
    if (this.#channel(channelId).messages.length === 0) {
      const messages = this.#forwardable(forward, from);
      await this.#handOver(channelId, by, messages, message, emit);
    }
    return { channelId };
  }

  /**
   * Forwards the user's messages `forward` to a thread from the channel it was opened from, and
   * then sends `message` there. Only the bot that opened the thread does so.
   */
  async forwardMessages(
    {
      channelId,
      forward,
      message,
    }: { channelId: string; forward: readonly string[]; message?: string },
    by: string | undefined,
    emit: Emit,
  ): Promise<{ channelId: string }> {
    const { thread, messages } = this.#thread(channelId);
    if (thread.by !== by) {
      throw new ThreadRefused(
        "A bot forwards messages only to a thread it opened.",
      );
    }
    const there = new Set(messages.map((each) => each.forwarded?.messageId));
    const again = forward.find((id) => there.has(id));
    if (again !== undefined) {
      throw new ThreadRefused(`Message "${again}" is already in the thread.`);
    }
    const forwarded = this.#forwardable(forward, thread.from);
    await this.#reopen(channelId, emit);
    await this.#handOver(channelId, by, forwarded, message, emit);
    return { channelId };
  }

  #forwardable(ids: readonly string[], from: string): ChannelMessage[] {
    const { messages } = this.#channel(from);
    for (const id of ids) {
      const message = messages.find(({ messageId }) => messageId === id);
      if (message === undefined) {
        throw new ThreadRefused(
          `Message "${id}" is not in the channel the thread is opened from.`,
        );
      }
      if (message.authorId !== USER_AUTHOR) {
        throw new ThreadRefused(
          `Message "${id}" is not the user's. Say what it says in a message of your own.`,
        );
      }
    }
    return messages.filter(({ messageId }) => ids.includes(messageId));
  }

  async #handOver(
    channelId: string,
    by: string,
    forwarded: readonly ChannelMessage[],
    message: string | undefined,
    emit: Emit,
  ): Promise<void> {
    const channel = this.#channel(channelId);
    const copies = forwarded.map((original) => ({
      original,
      messageId: uuidv7(),
    }));
    const noteId = message === undefined ? undefined : uuidv7();
    const last = noteId ?? copies[copies.length - 1]!.messageId;
    for (const { original, messageId } of copies) {
      const { content, attachments } = original;
      await emit(
        ChannelMessageReceived.create({
          channelId,
          messageId,
          content,
          mentions: mentionsIn(channel, content),
          ...(attachments?.length ? { attachments } : {}),
          forwarded: {
            channelId: original.channelId,
            messageId: original.messageId,
            by,
            last,
          },
        }),
        { correlationId: channelId },
      );
    }
    if (message !== undefined) {
      await emit(
        ChannelMessageSent.create({
          channelId,
          authorId: by,
          messageId: last,
          content: message,
          mentions: mentionsIn(channel, message),
          data: { thread: channelId },
        }),
        { correlationId: channelId },
      );
    }
    await this.#folded(() => this.#board.eventIdOf(last) !== undefined);
  }

  async #reopen(channelId: string, emit: Emit): Promise<void> {
    if (this.#channel(channelId).thread?.status === "resolved") {
      await emit(ThreadStatusSet.create({ channelId, status: "open" }), {
        correlationId: channelId,
      });
    }
  }

  /** Sets a thread's status, for `bot` only in a thread it is in. Without `channelId`, the thread of the bot session `runId`. */
  async setThreadStatus(
    {
      channelId,
      status,
      summary,
    }: { channelId?: string; status: ThreadStatus; summary?: string },
    { bot, runId }: { bot?: string; runId?: string },
    emit: Emit,
  ): Promise<{ channelId: string }> {
    const channel = this.#thread(
      channelId ??
        (bot === undefined || runId === undefined
          ? undefined
          : this.sessionOf(runId).channelId),
    );
    if (bot !== undefined) {
      this.#subscribed(bot, channel);
    }
    const set = () => {
      const { thread } = this.#channel(channel.channelId);
      return (
        thread?.status === status &&
        (summary === undefined || thread.summary === summary)
      );
    };
    if (!set()) {
      await emit(
        ThreadStatusSet.create({
          channelId: channel.channelId,
          status,
          ...(summary === undefined ? {} : { summary }),
        }),
        { correlationId: channel.channelId },
      );
      await this.#folded(set);
    }
    return { channelId: channel.channelId };
  }

  #thread(channelId: string | undefined): ChannelState & {
    thread: ChannelThread;
  } {
    if (channelId === undefined) {
      throw new ThreadRefused("Name the thread by its channelId.");
    }
    const channel = this.#channel(channelId);
    if (channel.thread === undefined) {
      throw new ThreadRefused(`Channel "${channelId}" is not a thread.`);
    }
    return channel as ChannelState & { thread: ChannelThread };
  }

  /**
   * Subscribes `bot` to the channel, changes how it is notified there, or with `off` takes it out.
   * The bot `by` does so only in a thread it opened.
   */
  async setSubscription(
    {
      channelId,
      bot,
      notify,
    }: {
      channelId: string;
      bot: string;
      notify: Subscription["notify"] | "off";
    },
    by: string | undefined,
    emit: Emit,
  ): Promise<{ channelId: string }> {
    const channel = this.#channel(channelId);
    if (channel.direct) {
      throw new Error("A direct message keeps its one bot.");
    }
    if (by !== undefined && channel.thread?.by !== by) {
      throw new ThreadRefused(
        "A bot sets subscriptions only in a thread it opened.",
      );
    }
    if (this.#bot(bot) === undefined) {
      throw new UnknownBot(bot);
    }
    const set = () => {
      const now = this.#channel(channelId).bots.find(
        (subscription) => subscription.bot === bot,
      );
      return notify === "off" ? now === undefined : now?.notify === notify;
    };
    if (!set()) {
      await emit(
        notify === "off"
          ? ChannelLeft.create({ channelId, bot })
          : ChannelJoined.create({ channelId, bot, notify }),
        { correlationId: channelId },
      );
      await this.#folded(set);
    }
    return { channelId };
  }

  async setChannelTopic(
    channelId: string,
    topic: string,
    emit: Emit,
  ): Promise<{ channelId: string }> {
    const set = () => this.#channel(channelId).topic?.text === topic;
    if (set()) {
      return { channelId };
    }
    await emit(ChannelTopicSet.create({ channelId, topic }), {
      correlationId: channelId,
    });
    await this.#folded(set);
    return { channelId };
  }

  async #openChannel(bot: BotDef, emit?: Emit): Promise<ChannelState> {
    const channelId = uuidv7();
    await (emit ?? this.#asBot(bot.id))(
      ChannelOpened.create({
        channelId,
        name: bot.name,
        bots: [{ bot: bot.id, notify: "all" }],
        direct: true,
      }),
      { correlationId: channelId },
    );
    await this.#folded(() => this.#board.get(channelId) !== undefined);
    return this.#board.get(channelId)!;
  }

  #asBot(bot: string): Emit {
    return async (pending, options) => {
      const [envelope] = await this.#log.append(pending, {
        origin: botOrigin(bot),
        ...options,
      });
      return envelope!;
    };
  }

  #asSystem: Emit = async (pending, options) => {
    const [envelope] = await this.#log.append(pending, {
      origin: "stelis",
      ...options,
    });
    return envelope!;
  };

  async #directFor(botId: string, emit?: Emit): Promise<ChannelState> {
    const bot = this.#bot(botId);
    if (bot === undefined) {
      throw new UnknownBot(botId);
    }
    return (
      this.#board.forBot(botId).findLast((channel) => channel.direct) ??
      (await this.#openChannel(bot, emit))
    );
  }

  async receiveForBot(
    botId: string,
    content: string,
    { attachments, emit, replyTo }: ChannelReceiveOptions = {},
  ): Promise<{ channelId: string; messageId: string }> {
    const channel = await this.#directFor(botId, emit);
    const { messageId } = await this.receive(channel.channelId, content, {
      attachments,
      emit,
      replyTo,
    });
    return { channelId: channel.channelId, messageId };
  }

  /** A message from the bot, outside any of its sessions. */
  async post(
    botId: string,
    content: string,
    {
      channelId,
      data,
      emit,
    }: {
      channelId?: string;
      data?: Record<string, unknown>;
      emit?: Emit;
    } = {},
  ): Promise<{ channelId: string; messageId: string }> {
    const channel =
      channelId === undefined
        ? await this.#directFor(botId, emit)
        : this.#channel(channelId);
    this.#subscribed(botId, channel);
    const messageId = uuidv7();
    await (emit ?? this.#asBot(botId))(
      ChannelMessageSent.create({
        channelId: channel.channelId,
        authorId: botId,
        messageId,
        content,
        mentions: mentionsIn(channel, content),
        ...(data === undefined ? {} : { data }),
      }),
      { correlationId: channel.channelId },
    );
    await this.#folded(() => this.#board.eventIdOf(messageId) !== undefined);
    return { channelId: channel.channelId, messageId };
  }

  async postSystem(
    channelId: string,
    content: string,
    {
      mentions = [],
      data,
      emit,
    }: {
      mentions?: string[];
      data?: Record<string, unknown>;
      emit?: Emit;
    } = {},
  ): Promise<{ channelId: string; messageId: string }> {
    const channel = this.#channel(channelId);
    for (const bot of mentions) {
      this.#subscribed(bot, channel);
    }
    const messageId = uuidv7();
    await (emit ?? this.#asSystem)(
      ChannelSystemMessagePosted.create({
        channelId,
        messageId,
        content,
        mentions: [...new Set(mentions)],
        ...(data === undefined ? {} : { data }),
      }),
      { correlationId: channelId },
    );
    await this.#folded(() => this.#board.eventIdOf(messageId) !== undefined);
    return { channelId, messageId };
  }

  /** A system message in the bot's direct message, which is opened when the bot has none. */
  async postSystemForBot(
    botId: string,
    content: string,
    options: Parameters<ChatService["postSystem"]>[2] = {},
  ): Promise<{ channelId: string; messageId: string }> {
    const channel = await this.#directFor(botId, options.emit);
    return await this.postSystem(channel.channelId, content, options);
  }

  /** The channel that holds message `messageId`. */
  channelOf(messageId: string): string {
    const message = this.#board.message(messageId);
    if (message === undefined) {
      throw new UnknownMessage(messageId);
    }
    return message.channelId;
  }

  list(bot?: string): ChannelSummary[] {
    const channels =
      bot === undefined ? this.#board.all() : this.#board.forBot(bot);
    return channels.map((channel) => this.#summary(channel));
  }

  get(channelId: string): ChannelSummary {
    return this.#summary(this.#channel(channelId));
  }

  messages(
    channelId: string,
    after?: string,
    authorId?: string,
  ): ChannelMessage[] {
    this.#channel(channelId);
    return this.#board.messagesAfter(channelId, { after, authorId });
  }

  /** A file attached to one of the channel's messages, and where its bytes are kept. */
  attachment(
    channelId: string,
    attachmentId: string,
  ): Attachment & { path: string } {
    const attachment = this.#channel(channelId)
      .messages.flatMap((message) => message.attachments ?? [])
      .find((file) => file.attachmentId === attachmentId);
    if (attachment === undefined) {
      throw new UnknownAttachment();
    }
    return { ...attachment, path: this.#attachments.path(attachmentId) };
  }

  /** The message as a bot session reads it: each attachment with its local path and URL. */
  forBot(message: ChannelMessage): BotChannelMessage {
    return this.#attachmentUrls.forBot(message);
  }

  /** Stores files a later message or command can carry, without a message of their own. */
  async upload(files: AsyncIterable<AttachmentSource>): Promise<Attachment[]> {
    const attachments = await this.#attachments.write(files);
    if (attachments.length === 0) {
      throw new UploadRefused("Attach at least one file.");
    }
    return attachments;
  }

  async receive(
    channelId: string,
    content: string,
    { attachments, emit, replyTo }: ChannelReceiveOptions = {},
  ): Promise<{ messageId: string }> {
    this.#hosted();
    if (this.#unsubscribe === undefined) {
      throw new ChannelNotReady();
    }
    const channel = this.#channel(channelId);
    if (
      replyTo !== undefined &&
      !channel.messages.some((message) => message.messageId === replyTo)
    ) {
      throw new UnknownMessage(replyTo);
    }
    if (attachments?.length) {
      await this.#attachments.fetch?.(attachments);
    }
    const append = emit ?? this.#asSystem;
    await this.#reopen(channelId, append);
    const mentions = channel.public
      ? parseMentions(
          content,
          this.#bots.all().map(({ id }) => id),
        )
      : mentionsIn(channel, content);
    for (const bot of mentions) {
      if (!isIn(bot, channel)) {
        await append(
          ChannelJoined.create({ channelId, bot, notify: "mentions" }),
          { correlationId: channelId },
        );
      }
    }
    const messageId = uuidv7();
    await append(
      ChannelMessageReceived.create({
        channelId,
        messageId,
        ...(replyTo === undefined ? {} : { replyTo }),
        content,
        mentions,
        ...(attachments?.length ? { attachments } : {}),
      }),
      { correlationId: channelId },
    );
    await this.#folded(() => this.#board.eventIdOf(messageId) !== undefined);
    return { messageId };
  }

  /** Makes the channel's next notification start a new session for every bot in it, if any bot has one. */
  async resetSession(
    channelId: string,
    emit: Emit,
  ): Promise<{ reset: boolean }> {
    const channel = this.#channel(channelId);
    const has = () =>
      channel.bots.some(
        ({ bot }) => this.#board.session(bot, channelId) !== undefined,
      );
    if (!has()) {
      return { reset: false };
    }
    await emit(ChannelSessionReset.create({ channelId }), {
      correlationId: channelId,
    });
    await this.#folded(() => !has());
    return { reset: true };
  }

  #subscribed(bot: string, channel: ChannelState): void {
    if (!isIn(bot, channel)) {
      throw new NotSubscribed(bot, channel.channelId);
    }
  }

  #readable(bot: string, channel: ChannelState): void {
    if (!channel.public) {
      this.#subscribed(bot, channel);
    }
  }

  #publicChannel(channelId: string): ChannelState {
    const channel = this.#channel(channelId);
    if (!channel.public) {
      throw new ChannelNotPublic(channelId);
    }
    return channel;
  }

  /** The public channels and the channels the bot session `runId` is in. */
  listChannels(runId: string): BotChannelView[] {
    const { bot } = this.sessionOf(runId);
    return this.#board.all().flatMap((channel) => {
      const joined = isIn(bot, channel);
      if (!joined && !channel.public) {
        return [];
      }
      const last = channel.messages.at(-1);
      return [
        {
          channelId: channel.channelId,
          name: channel.name,
          public: channel.public,
          joined,
          bots: [...channel.bots],
          ...(channel.topic === undefined ? {} : { topic: channel.topic.text }),
          ...(channel.thread === undefined ? {} : { thread: channel.thread }),
          ...(last === undefined ? {} : { lastMessageAt: last.at }),
        },
      ];
    });
  }

  /** Subscribes the bot of session `runId` to a public channel, or changes how it is notified there. */
  async joinChannel(
    runId: string,
    channelId: string,
    notify: Subscription["notify"] = "mentions",
  ): Promise<{ channelId: string; notify: Subscription["notify"] }> {
    const session = this.sessionOf(runId);
    await this.#join(session, runId, this.#publicChannel(channelId), notify);
    return { channelId, notify };
  }

  async leaveChannel(
    runId: string,
    channelId: string,
  ): Promise<{ channelId: string }> {
    const session = this.sessionOf(runId);
    const channel = this.#publicChannel(channelId);
    this.#subscribed(session.bot, channel);
    await this.#log.append(
      ChannelLeft.create({ channelId, bot: session.bot }),
      this.#sessionLineage(session, runId),
    );
    await this.#folded(() => !isIn(session.bot, this.#channel(channelId)));
    return { channelId };
  }

  async #join(
    session: BotSessionOf,
    runId: string,
    channel: ChannelState,
    notify: Subscription["notify"],
  ): Promise<void> {
    const { channelId } = channel;
    const joined = (state: ChannelState) =>
      state.bots.some(
        (subscription) =>
          subscription.bot === session.bot && subscription.notify === notify,
      );
    if (joined(channel)) {
      return;
    }
    await this.#log.append(
      ChannelJoined.create({ channelId, bot: session.bot, notify }),
      this.#sessionLineage(session, runId),
    );
    await this.#folded(() => joined(this.#channel(channelId)));
  }

  /**
   * Sends `content` as the bot session `runId` to a channel it is subscribed to. A public channel
   * the bot is not in is joined first.
   */
  async sendMessage(
    runId: string,
    channelId: string,
    content: string,
    done?: true,
  ): Promise<void> {
    const session = this.sessionOf(runId);
    const channel = this.#channel(channelId);
    if (channel.public && !isIn(session.bot, channel)) {
      await this.#join(session, runId, channel, "mentions");
    } else {
      this.#subscribed(session.bot, channel);
    }
    await this.#log.append(
      SendBotReply.create({
        channelId,
        runId,
        content,
        ...(done ? { done } : {}),
      }),
      this.#sessionLineage(session, runId),
    );
  }

  /** Sends `content` as the bot session `runId` into its own channel. */
  async reply(runId: string, content: string, done?: true): Promise<void> {
    const { channelId } = this.sessionOf(runId);
    await this.sendMessage(runId, channelId, content, done);
  }

  /** A message in a public channel or one the bot session `runId` is subscribed to. */
  getMessage(runId: string, messageId: string): BotChannelMessage {
    const session = this.sessionOf(runId);
    const message = this.#board.message(messageId);
    if (message === undefined) {
      throw new UnknownMessage(messageId);
    }
    this.#readable(session.bot, this.#channel(message.channelId));
    return this.forBot(message);
  }

  /** Up to `size` messages, oldest first: the latest, or the ones before `before`. */
  getMessages(
    runId: string,
    channelId: string,
    { before, size }: { before?: string; size: number },
  ): BotChannelMessage[] {
    const session = this.sessionOf(runId);
    const channel = this.#channel(channelId);
    this.#readable(session.bot, channel);
    const { messages } = channel;
    const end =
      before === undefined
        ? messages.length
        : messages.findIndex((message) => message.messageId === before);
    if (end < 0) {
      throw new UnknownMessage(before!);
    }
    const count = Math.min(Math.max(1, size), MAX_MESSAGES_PAGE);
    return messages
      .slice(Math.max(0, end - count), end)
      .map((message) => this.forBot(message));
  }

  async deliverReply(
    command: Envelope<z.infer<typeof SendBotReply.schema>>,
  ): Promise<{ channelId: string; messageId: string }> {
    const { channelId, runId, content, notice, attachments, done } =
      command.payload;
    const channel = this.#channel(channelId);
    const session = this.sessionOf(runId);
    this.#subscribed(session.bot, channel);
    const messageId = uuidv7();
    await this.#log.append(
      ChannelMessageSent.create({
        channelId,
        authorId: session.bot,
        messageId,
        content,
        mentions: mentionsIn(channel, content),
        ...(notice ? { notice } : {}),
        ...(attachments?.length ? { attachments } : {}),
        ...(done ? { done } : {}),
      }),
      { ...this.#sessionLineage(session, runId), causationId: command.id },
    );
    if (done && channel.thread !== undefined && !channel.thread.step) {
      await this.#reportThread(channel, session.bot, content, command.id);
    }
    return { channelId, messageId };
  }

  async #reportThread(
    { channelId, name, thread }: ChannelState,
    bot: string,
    content: string,
    causationId: string,
  ): Promise<void> {
    const from =
      thread === undefined ? undefined : this.#board.get(thread.from);
    if (thread === undefined || from === undefined) {
      return;
    }
    await this.#log.append(
      ChannelSystemMessagePosted.create({
        channelId: from.channelId,
        messageId: uuidv7(),
        content: `${this.#bot(bot)?.name ?? bot} reports the work in thread ${JSON.stringify(name)} (channel ${channelId}) as finished:\n\n${content}`,
        mentions: isIn(thread.by, from) ? [thread.by] : [],
        data: { thread: channelId },
      }),
      { origin: "stelis", correlationId: from.channelId, causationId },
    );
  }

  /** Shows `text` as the channel's status while `runId` runs; undefined clears it. */
  activity(runId: string, text: string | undefined): { shown: boolean } {
    this.sessionOf(runId);
    return { shown: this.#hosted().activity(runId, text) };
  }

  async done(
    runId: string,
    deferDone?: (finish: () => void) => void,
  ): Promise<{ done: boolean }> {
    const sessions = this.#hosted();
    const session = this.sessionOf(runId);
    const running = () => sessions.session(runId) !== undefined;
    if (!running()) {
      return { done: false };
    }
    this.#noticeIfSilent(session, runId);
    if (deferDone) {
      deferDone(() => {
        if (running()) {
          sessions.done(runId);
        }
      });
      return { done: true };
    }
    return { done: sessions.done(runId) };
  }

  #noticeIfSilent(session: BotSessionOf, runId: string): void {
    if (this.#pendingNotices.has(runId)) {
      return;
    }
    const lineage = this.#sessionLineage(session, runId);
    const timer = setTimeout(() => {
      this.#pendingNotices.delete(runId);
      const replied = this.#board
        .get(session.channelId)
        ?.messages.some((message) => message.runId === runId);
      if (replied) {
        return;
      }
      this.#log
        .append(
          SendBotReply.create({
            channelId: session.channelId,
            runId,
            content: "Session finished",
            notice: "session-finished",
          }),
          lineage,
        )
        .catch((err: unknown) => {
          this.#warn(
            `Bot session "${runId}" could not post its notice: ${reason(err)}`,
          );
        });
    }, this.#sessionFinishedDelayMs);
    this.#pendingNotices.set(runId, timer);
  }

  /**
   * The next message after `after`, by `authorId` when given, the channel's
   * status once it differs from `status`, or `pending` when the wait elapses.
   */
  async wait(
    channelId: string,
    options: ChannelWaitOptions = {},
  ): Promise<ChannelWaitResult> {
    const channel = this.#channel(channelId);
    const { signal, timeoutMs } = options;

    const check = (): ChannelWaitResult | undefined => {
      const [message] = this.#board.messagesAfter(channel.channelId, {
        after: options.after,
        authorId: options.authorId,
      });
      if (message !== undefined) {
        return { message };
      }
      if (options.status !== undefined) {
        const { running } = this.#status(channelId);
        const status: ChannelStatus =
          running === undefined ? "idle" : "running";
        if (status !== options.status) {
          return { status, running };
        }
      }
      return undefined;
    };

    const now = check();
    if (now !== undefined) {
      return now;
    }
    if (signal?.aborted) {
      return { pending: true };
    }

    return new Promise<ChannelWaitResult>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const settle = (result: ChannelWaitResult) => {
        unsubscribeBoard();
        unsubscribeSessions();
        if (timer !== undefined) {
          clearTimeout(timer);
        }
        signal?.removeEventListener("abort", onAbort);
        resolve(result);
      };
      const recheck = () => {
        const result = check();
        if (result !== undefined) {
          settle(result);
        }
      };
      const onAbort = () => settle({ pending: true });
      const unsubscribeBoard = this.#board.onEvent(recheck);
      const unsubscribeSessions = this.#onChange(recheck);
      signal?.addEventListener("abort", onAbort, { once: true });
      if (timeoutMs !== undefined) {
        timer = setTimeout(() => settle({ pending: true }), timeoutMs);
      }
    });
  }

  stopChannel(channelId: string): { stopped: boolean } {
    this.#channel(channelId);
    return { stopped: this.#hosted().stopSession(channelId) };
  }

  toolsForRun(runId: string): readonly BotTool[] {
    const { bot } = this.sessionOf(runId);
    const def = this.#bot(bot);
    if (def === undefined) {
      throw new UnknownBot(bot);
    }
    return def.mcpTools;
  }

  /**
   * Sends a tool's command on the session's behalf and resolves with the
   * command outcome, or answers a query tool with its result. Refuses tools the bot does not list and input the
   * tool's schema rejects, with the issues.
   */
  async runTool(
    runId: string,
    toolName: string,
    input: unknown,
    signal: AbortSignal,
  ): Promise<BotToolResult> {
    const session = this.sessionOf(runId);
    const bot = this.#bot(session.bot);
    if (bot === undefined) {
      throw new UnknownBot(session.bot);
    }
    const tool = bot.mcpTools.find(
      (candidate) => nameOfTool(candidate) === toolName,
    );
    if (tool === undefined) {
      throw new UnknownTool(bot.name, toolName);
    }
    return this.#callTool(session, runId, toolName, tool, input, signal);
  }

  /** Calls one of the bot's trigger tools, as {@link runTool} calls the bot's own tools. */
  async runTriggerTool(
    runId: string,
    toolName: TriggerToolName,
    input: unknown,
    signal: AbortSignal,
  ): Promise<BotToolResult> {
    const session = this.sessionOf(runId);
    if (this.botTriggerEvents(session.bot) === undefined) {
      throw new UnknownTool(
        this.#bot(session.bot)?.name ?? session.bot,
        toolName,
      );
    }
    const { tool, payload } = TRIGGER_TOOLS[toolName](session.bot, input);
    return this.#callTool(session, runId, toolName, tool, payload, signal);
  }

  /** Calls one of the thread tools, as {@link runTool} calls the bot's own tools. */
  async runThreadTool(
    runId: string,
    toolName: ThreadToolName,
    input: unknown,
    signal: AbortSignal,
  ): Promise<BotToolResult> {
    const session = this.sessionOf(runId);
    const tool = THREAD_TOOLS[toolName];
    return this.#callTool(session, runId, toolName, tool, input, signal);
  }

  botTriggerEvents(bot: string): readonly BotTriggerSpec[] | undefined {
    return this.#bots.triggerEvents(bot);
  }

  async #callTool(
    session: BotSessionOf,
    runId: string,
    toolName: string,
    tool: BotTool,
    input: unknown,
    signal: AbortSignal,
  ): Promise<BotToolResult> {
    const lineage = this.#sessionLineage(session, runId);
    const router = this.#router;
    if (router === undefined) {
      throw new Error("This server has no command router for bot tools.");
    }

    const callId = uuidv7();
    const startedAt = Date.now();
    await this.#log.append(
      ChannelToolStarted.create({
        channelId: session.channelId,
        bot: session.bot,
        callId,
        tool: toolName,
        summary: toolName,
        ...(isRecord(input) ? { input } : {}),
      }),
      lineage,
    );
    const finished = (result: { output?: string; error?: string }) =>
      this.#log.append(
        ChannelToolFinished.create({
          channelId: session.channelId,
          bot: session.bot,
          callId,
          ...result,
          durationMs: Date.now() - startedAt,
        }),
        lineage,
      );
    try {
      const outcome = await sendTool(
        { log: this.#log, router, queries: this.#queries },
        tool,
        input,
        lineage,
        signal,
      );
      await finished({ output: clip(JSON.stringify(outcome, null, 2)) });
      return outcome;
    } catch (err) {
      await finished({ error: clip(reason(err)) });
      throw err;
    }
  }

  #channel(channelId: string): ChannelState {
    const channel = this.#board.get(channelId);
    if (channel === undefined) {
      throw new UnknownChannel(channelId);
    }
    return channel;
  }

  sessionOf(runId: string): BotSessionOf {
    const running = this.#sessions?.session(runId);
    if (running !== undefined) {
      return running;
    }
    const run = this.#runBoard.get(runId);
    const { bot, channelId, lastMessageId } = run?.tags ?? {};
    if (
      run?.runType !== BOT_SESSION_RUN_TYPE ||
      typeof bot !== "string" ||
      typeof channelId !== "string"
    ) {
      throw new NotABotSession(runId);
    }
    return {
      bot,
      channelId,
      ...(typeof lastMessageId === "string" ? { lastMessageId } : {}),
    };
  }

  #sessionLineage(session: BotSessionOf, runId: string): AppendOptions {
    return {
      origin: botOrigin(session.bot),
      runId,
      correlationId: session.channelId,
      causationId:
        session.lastMessageId === undefined
          ? undefined
          : this.#board.eventIdOf(session.lastMessageId),
    };
  }

  #summary(channel: ChannelState): ChannelSummary {
    const {
      running,
      queued,
      queuedMessageIds = [],
      activity,
    } = this.#status(channel.channelId);
    const { messages } = channel;
    return {
      channelId: channel.channelId,
      name: channel.name,
      bots: [...channel.bots],
      ...(channel.public ? { public: true as const } : {}),
      ...(channel.thread === undefined ? {} : { thread: channel.thread }),
      openedAt: channel.openedAt.toISOString(),
      status: running === undefined ? "idle" : "running",
      ...(running === undefined ? {} : { running }),
      ...(activity === undefined ? {} : { activity }),
      queued,
      queuedMessageIds,
      messages: messages.length,
      ...(messages.length === 0
        ? {}
        : { lastMessageId: messages[messages.length - 1]!.messageId }),
    };
  }

  #folded(predicate: () => boolean): Promise<void> {
    if (predicate()) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        unsubscribe();
        this.#warn("ChannelBoard did not fold an append in time.");
        resolve();
      }, this.#foldTimeoutMs);
      const unsubscribe = this.#board.onEvent(() => {
        if (!predicate()) {
          return;
        }
        clearTimeout(timer);
        unsubscribe();
        resolve();
      });
    });
  }
}

const THREAD_TOOLS: Record<ThreadToolName, BotTool> = {
  openThread: OpenThread,
  forwardMessages: ForwardMessages,
  setThreadStatus: SetThreadStatus,
  setSubscription: SetSubscription,
};

const TRIGGER_TOOLS: Record<
  TriggerToolName,
  (bot: string, input: unknown) => { tool: BotTool; payload: unknown }
> = {
  listTriggers: (bot) => ({ tool: ListBotTriggers, payload: { bot } }),
  setTrigger: (_, input) => ({ tool: SetBotTrigger, payload: input }),
  removeTrigger: (bot, input) => ({
    tool: RemoveBotTrigger,
    payload: { ...(isRecord(input) ? input : {}), bot },
  }),
};

function isIn(bot: string, channel: ChannelState): boolean {
  return channel.bots.some((subscription) => subscription.bot === bot);
}

function mentionsIn(channel: ChannelState, content: string): string[] {
  return parseMentions(
    content,
    channel.bots.map(({ bot }) => bot),
  );
}

const TOOL_OUTPUT_LIMIT = 4_000;

function clip(text: string): string {
  return text.length > TOOL_OUTPUT_LIMIT
    ? `${text.slice(0, TOOL_OUTPUT_LIMIT - 1)}…`
    : text;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
