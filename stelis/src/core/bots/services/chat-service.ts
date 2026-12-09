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
  ChannelNotReady,
  DirectoryRefused,
  NotABotSession,
  NotSubscribed,
  UnknownBot,
  UnknownAttachment,
  UnknownChannel,
  UnknownMessage,
  UnknownTool,
  UploadRefused,
} from "../errors/bot-errors.js";
import { isTerminal, type RunState } from "../../runs/projections/run-fold.js";
import {
  ChannelMessageReceived,
  ChannelMessageSent,
  ChannelOpened,
  ChannelSessionReset,
  ChannelSystemMessagePosted,
  ChannelToolFinished,
  ChannelToolStarted,
  DirectoryAsked,
  ThreadDirectorySet,
  type Subscription,
} from "../../system/events/stelis-events.js";
import { SendBotReply } from "../../system/commands/stelis-commands.js";
import { BOT_SESSION_RUN_TYPE } from "../../system/definitions/stelis-runs.js";
import {
  botOrigin,
  parseMentions,
  SYSTEM_AUTHOR,
  toolName as nameOfTool,
  USER_AUTHOR,
  type BotChannelMessage,
  type BotDef,
  type BotTool,
  type ChannelMessage,
} from "../definitions/bot.js";
import { botInChannel, type ChannelDef } from "../definitions/channel.js";
import type { ChannelBoard } from "./channel-board.js";
import {
  conversation,
  conversationDirectory,
  type ChannelState,
} from "../projections/channel-fold.js";
import type { AgentsConfig } from "../../config/definitions/agents.js";
import type { RunningSession } from "./bot-session-host.js";
import { DynamicBotError } from "../errors/bot-errors.js";
import type {
  BotSettings,
  DynamicBotRegistry,
  DynamicBotInstance,
} from "./dynamic-bot-registry.js";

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
  stopSession(channelId: string, threadId?: string): boolean;
  done(runId: string): boolean;
  status(
    channelId: string,
    threadId?: string,
  ): {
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
  bots: readonly BotDef[];
  channels?: readonly ChannelDef[];
  botRegistry?: DynamicBotRegistry;
  /** Without it, the bots run in another process and a channel's status comes from `runBoard`. */
  sessions?: ChatSessions;
  runBoard: ChatRuns;
  router?: CommandRouter;
  queries?: Queries;
  /** The config's `agents`. A bot whose agent has no `cwd` answers only in a conversation with a directory, which the chat asks the user for. */
  agents?: AgentsConfig;
  /** Without it, every directory is taken to exist. */
  directoryExists?: (path: string) => boolean;
  warn?: (message: string) => void;
  foldTimeoutMs?: number;
  sessionFinishedDelayMs?: number;
}

interface WaitingConversation {
  channelId: string;
  threadId?: string;
  bots: Map<string, ChannelMessage[]>;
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
  threadId?: string;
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

/** The bot session a run is, wherever it runs. */
export interface BotSessionOf {
  bot: string;
  channelId: string;
  threadId?: string;
  lastMessageId?: string;
}

export const MAX_MESSAGES_PAGE = 100;

const DEFAULT_FOLD_TIMEOUT_MS = 5_000;
const DEFAULT_SESSION_FINISHED_DELAY_MS = 5_000;
const ABSOLUTE_PATH = /^(?:\/|[A-Za-z]:[\\/]|\\\\)/;
const NAMES = new Intl.ListFormat("en", { type: "conjunction" });
export class ChatService {
  readonly #attachments: AttachmentStore;
  readonly #attachmentUrls: AttachmentUrls;
  readonly #botRegistry: DynamicBotRegistry | undefined;
  readonly #log: EventLog;
  readonly #board: ChannelBoard;
  readonly #bots = new Map<string, BotDef>();
  readonly #channels: readonly ChannelDef[];
  readonly #sessions: ChatSessions | undefined;
  readonly #runBoard: ChatRuns;
  readonly #router: CommandRouter | undefined;
  readonly #queries: Queries | undefined;
  readonly #agents: AgentsConfig | undefined;
  readonly #directoryExists: ((path: string) => boolean) | undefined;
  readonly #waiting = new Map<string, WaitingConversation>();
  readonly #asking = new Set<string>();
  readonly #warn: (message: string) => void;
  readonly #foldTimeoutMs: number;
  readonly #sessionFinishedDelayMs: number;
  readonly #pendingNotices = new Map<string, ReturnType<typeof setTimeout>>();
  #unsubscribe: (() => void) | undefined;

  constructor(options: ChatServiceOptions) {
    this.#attachments = options.attachments;
    this.#attachmentUrls =
      options.attachmentUrls ?? new AttachmentUrls(options.attachments);
    this.#botRegistry = options.botRegistry;
    this.#log = options.log;
    this.#board = options.board;
    this.#channels = options.channels ?? [];
    this.#sessions = options.sessions;
    this.#runBoard = options.runBoard;
    this.#router = options.router;
    this.#queries = options.queries;
    this.#agents = options.agents;
    this.#directoryExists = options.directoryExists;
    this.#warn = options.warn ?? (() => {});
    this.#foldTimeoutMs = options.foldTimeoutMs ?? DEFAULT_FOLD_TIMEOUT_MS;
    this.#sessionFinishedDelayMs =
      options.sessionFinishedDelayMs ?? DEFAULT_SESSION_FINISHED_DELAY_MS;
    for (const bot of options.bots) {
      this.#bots.set(bot.id, bot);
    }
  }

  bots(): BotDef[] {
    return this.#botRegistry?.all() ?? [...this.#bots.values()];
  }

  dynamicBotTemplates() {
    return this.#botRegistry?.templates() ?? [];
  }

  dynamicBotInstance(name: string) {
    return this.#botRegistry?.instance(name);
  }

  botSettings(id: string) {
    return this.#botRegistry?.settings(id);
  }

  async updateBotSettings(
    id: string,
    input: unknown,
    emit: Emit,
  ): Promise<BotSettings> {
    if (!this.#botRegistry) {
      throw new DynamicBotError(
        "no_bot_settings",
        `Bot "${id}" has no settings.`,
      );
    }
    return this.#botRegistry.updateSettings(id, input, emit);
  }

  async updateDynamicBot(
    name: string,
    input: unknown,
    emit: Emit,
  ): Promise<DynamicBotInstance> {
    if (!this.#botRegistry) {
      throw new DynamicBotError(
        "unknown_dynamic_bot",
        `Dynamic bot "${name}" does not exist.`,
      );
    }
    return this.#botRegistry.update(name, input, emit);
  }

  async createDynamicBot(
    input: unknown,
    emit: Emit,
  ): Promise<DynamicBotInstance> {
    if (!this.#botRegistry) {
      throw new DynamicBotError(
        "unknown_bot_template",
        "This server has no dynamic bot templates.",
      );
    }
    return this.#botRegistry.create(input, emit);
  }

  async writeBotProfile(
    runId: string | undefined,
    profile: string,
    emit: Emit,
  ): Promise<DynamicBotInstance> {
    if (runId === undefined) {
      throw new Error("Only a bot's session writes its profile.");
    }
    const { bot } = this.sessionOf(runId);
    const instance = this.#botRegistry?.instance(bot);
    if (this.#botRegistry === undefined || instance === undefined) {
      throw new DynamicBotError(
        "bot_defined_in_code",
        `Bot "${bot}" is defined in code, so its profile cannot change in the app.`,
      );
    }
    return this.#botRegistry.update(
      bot,
      { ...instance, prompt: profile },
      emit,
    );
  }

  previewDynamicBot(input: unknown) {
    if (!this.#botRegistry) {
      throw new DynamicBotError(
        "unknown_bot_template",
        "This server has no dynamic bot templates.",
      );
    }
    return this.#botRegistry.preview(input);
  }

  #bot(id: string): BotDef | undefined {
    return this.#botRegistry?.get(id) ?? this.#bots.get(id);
  }

  #botIn(id: string, channelId: string): BotDef | undefined {
    const bot = this.#bot(id);
    return bot === undefined
      ? undefined
      : botInChannel(
          bot,
          this.#channels.find((def) => def.id === channelId),
        );
  }

  /** Opens the configured channels the log does not hold as configured, then notifies bots of each new message. */
  async start(): Promise<void> {
    if (this.#unsubscribe) {
      throw new Error("ChatService is already started.");
    }
    const sessions = this.#hosted();
    for (const { id, name, bots } of this.#channels) {
      const open = this.#board.get(id);
      if (
        open !== undefined &&
        open.name === name &&
        sameSubscriptions(open.bots, bots)
      ) {
        continue;
      }
      await this.#asSystem(
        ChannelOpened.create({
          channelId: id,
          name,
          bots: bots.map(({ bot, notify }) => ({ bot, notify })),
        }),
        { correlationId: id },
      );
    }
    this.#waitForAskedDirectories();
    this.#unsubscribe = this.#board.onEvent((event) => {
      if (ThreadDirectorySet.is(event)) {
        this.#resume(event.payload.channelId);
        return;
      }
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
      const { channelId, threadId } = message;
      const waiting: string[] = [];
      for (const bot of this.#notified(message)) {
        if (this.#needsDirectory(bot, channelId, threadId)) {
          this.#wait(bot, channelId, threadId, [message]);
          waiting.push(bot);
        } else {
          sessions.received(bot, message);
        }
      }
      if (waiting.length > 0) {
        this.#askDirectory(channelId, threadId, waiting);
      }
    });
  }

  #needsDirectory(botId: string, channelId: string, threadId?: string) {
    const bot = this.#botIn(botId, channelId);
    const channel = this.#board.get(channelId);
    return (
      bot?.agent !== undefined &&
      this.#agents?.[bot.agent]?.cwd === undefined &&
      channel !== undefined &&
      conversationDirectory(channel, threadId) === undefined
    );
  }

  #wait(
    bot: string,
    channelId: string,
    threadId: string | undefined,
    messages: readonly ChannelMessage[],
  ): void {
    const key = threadId ?? channelId;
    let waiting = this.#waiting.get(key);
    if (waiting === undefined) {
      waiting = {
        channelId,
        ...(threadId === undefined ? {} : { threadId }),
        bots: new Map(),
      };
      this.#waiting.set(key, waiting);
    }
    waiting.bots.set(bot, [...(waiting.bots.get(bot) ?? []), ...messages]);
  }

  #askDirectory(
    channelId: string,
    threadId: string | undefined,
    bots: string[],
  ): void {
    const key = threadId ?? channelId;
    const channel = this.#board.get(channelId);
    if (
      channel === undefined ||
      this.#asking.has(key) ||
      directoryAskedIn(channel, threadId)
    ) {
      return;
    }
    this.#asking.add(key);
    const names = bots.map((bot) => this.#bot(bot)?.name ?? bot);
    const data: DirectoryAsked = { ask: "directory", bots };
    this.postSystem(
      channelId,
      `Which folder ${names.length === 1 ? "does" : "do"} ${NAMES.format(names)} work in?`,
      { ...(threadId === undefined ? {} : { threadId }), data },
    )
      .catch((err: unknown) => {
        this.#warn(
          `Channel "${channelId}" could not ask for a directory: ${reason(err)}`,
        );
      })
      .finally(() => this.#asking.delete(key));
  }

  #resume(channelId: string): void {
    for (const [key, waiting] of this.#waiting) {
      if (waiting.channelId !== channelId) {
        continue;
      }
      for (const [bot, [first, ...more]] of waiting.bots) {
        if (
          first === undefined ||
          this.#needsDirectory(bot, channelId, waiting.threadId)
        ) {
          continue;
        }
        waiting.bots.delete(bot);
        this.#hosted().received(bot, first, ...more);
      }
      if (waiting.bots.size === 0) {
        this.#waiting.delete(key);
      }
    }
  }

  #waitForAskedDirectories(): void {
    for (const channel of this.#board.all()) {
      const { channelId } = channel;
      const asked = new Set(
        channel.messages
          .filter(isDirectoryAsk)
          .map((message) => message.threadId),
      );
      for (const threadId of asked) {
        const messages = channel.messages.filter(
          (message) => message.threadId === threadId,
        );
        for (const { bot } of channel.bots) {
          if (!this.#needsDirectory(bot, channelId, threadId)) {
            continue;
          }
          const seen = this.#board.session(
            bot,
            channelId,
            threadId,
          )?.lastSeenMessageId;
          const unanswered = messages
            .slice(
              messages.findIndex((message) => message.messageId === seen) + 1,
            )
            .filter((message) => this.#notified(message).includes(bot));
          if (unanswered.length > 0) {
            this.#wait(bot, channelId, threadId, unanswered);
          }
        }
      }
    }
  }

  #notified(message: ChannelMessage): string[] {
    const channel = this.#board.get(message.channelId);
    return (channel?.bots ?? [])
      .filter(
        ({ bot, notify }) =>
          bot !== message.authorId &&
          ((message.authorId === USER_AUTHOR && notify === "all") ||
            message.mentions.includes(bot)),
      )
      .map(({ bot }) => bot);
  }

  #hosted(): ChatSessions {
    if (this.#sessions === undefined) {
      throw new BotsHostedElsewhere();
    }
    return this.#sessions;
  }

  #status(channelId: string, threadId?: string): SessionStatus {
    if (this.#sessions !== undefined) {
      return this.#sessions.status(channelId, threadId);
    }
    const running = this.#runBoard
      .all()
      .findLast(
        (run) =>
          run.runType === BOT_SESSION_RUN_TYPE &&
          run.tags["channelId"] === channelId &&
          run.tags["threadId"] === threadId &&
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
  ): Promise<{ channelId: string }> {
    const ids = bots.map(({ bot }) => bot);
    const twice = ids.find((id, index) => ids.indexOf(id) !== index);
    if (twice !== undefined) {
      throw new Error(`Channel "${name}" subscribes bot "${twice}" twice.`);
    }
    const unknown = ids.find((id) => this.#bot(id) === undefined);
    if (unknown !== undefined) {
      throw new UnknownBot(unknown);
    }
    const channelId = uuidv7();
    await emit(
      ChannelOpened.create({
        channelId,
        name,
        bots: bots.map(({ bot, notify }) => ({ bot, notify })),
      }),
      { correlationId: channelId },
    );
    await this.#folded(() => this.#board.get(channelId) !== undefined);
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
    { attachments, emit, threadId }: ChannelReceiveOptions = {},
  ): Promise<{ channelId: string; messageId: string }> {
    const channel = await this.#directFor(botId, emit);
    const { messageId } = await this.receive(channel.channelId, content, {
      attachments,
      emit,
      threadId,
    });
    return { channelId: channel.channelId, messageId };
  }

  /** A message from the bot, outside any of its sessions. */
  async post(
    botId: string,
    content: string,
    {
      channelId,
      threadId,
      emit,
    }: { channelId?: string; threadId?: string; emit?: Emit } = {},
  ): Promise<{ channelId: string; messageId: string }> {
    const channel =
      channelId === undefined
        ? await this.#directFor(botId, emit)
        : this.#channel(channelId);
    this.#subscribed(botId, channel);
    this.#threadRoot(channel, threadId);
    const messageId = uuidv7();
    await (emit ?? this.#asBot(botId))(
      ChannelMessageSent.create({
        channelId: channel.channelId,
        authorId: botId,
        messageId,
        ...(threadId === undefined ? {} : { threadId }),
        content,
        mentions: mentionsIn(channel, content),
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
      threadId,
      mentions = [],
      data,
      emit,
    }: {
      threadId?: string;
      mentions?: string[];
      data?: Record<string, unknown>;
      emit?: Emit;
    } = {},
  ): Promise<{ channelId: string; messageId: string }> {
    const channel = this.#channel(channelId);
    for (const bot of mentions) {
      this.#subscribed(bot, channel);
    }
    this.#threadRoot(channel, threadId);
    const messageId = uuidv7();
    await (emit ?? this.#asSystem)(
      ChannelSystemMessagePosted.create({
        channelId,
        messageId,
        ...(threadId === undefined ? {} : { threadId }),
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

  get(channelId: string, threadId?: string): ChannelSummary {
    return this.#summary(this.#channel(channelId), threadId);
  }

  messages(
    channelId: string,
    after?: string,
    authorId?: string,
    threadId?: string,
  ): ChannelMessage[] {
    this.#channel(channelId);
    return this.#board.messagesAfter(channelId, { after, authorId, threadId });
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
    { attachments, emit, threadId }: ChannelReceiveOptions = {},
  ): Promise<{ messageId: string }> {
    this.#hosted();
    if (this.#unsubscribe === undefined) {
      throw new ChannelNotReady();
    }
    const channel = this.#channel(channelId);
    this.#threadRoot(channel, threadId);
    if (attachments?.length) {
      await this.#attachments.fetch?.(attachments);
    }
    const messageId = uuidv7();
    await (emit ?? this.#asSystem)(
      ChannelMessageReceived.create({
        channelId,
        messageId,
        ...(threadId === undefined ? {} : { threadId }),
        content,
        mentions: mentionsIn(channel, content),
        ...(attachments?.length ? { attachments } : {}),
      }),
      { correlationId: channelId },
    );
    await this.#folded(() => this.#board.eventIdOf(messageId) !== undefined);
    return { messageId };
  }

  /** Makes the conversation's next notification start a new session for every bot in it, if any bot has one. */
  async resetSession(
    channelId: string,
    threadId: string | undefined,
    emit: Emit,
  ): Promise<{ reset: boolean }> {
    const channel = this.#channel(channelId);
    this.#threadRoot(channel, threadId);
    const has = () =>
      channel.bots.some(
        ({ bot }) =>
          this.#board.session(bot, channelId, threadId) !== undefined,
      );
    if (!has()) {
      return { reset: false };
    }
    await emit(
      ChannelSessionReset.create({
        channelId,
        ...(threadId === undefined ? {} : { threadId }),
      }),
      { correlationId: channelId },
    );
    await this.#folded(() => !has());
    return { reset: true };
  }

  /** Sets the directory of the thread, or of the channel's top-level messages without `threadId`; the bots waiting for it answer. */
  async setThreadDirectory(
    channelId: string,
    threadId: string | undefined,
    cwd: string,
    emit: Emit,
  ): Promise<void> {
    this.#threadRoot(this.#channel(channelId), threadId);
    if (!ABSOLUTE_PATH.test(cwd)) {
      throw new DirectoryRefused(
        `"${cwd}" is not an absolute path. Write the whole path of the folder, such as /Users/me/notes.`,
      );
    }
    if (this.#directoryExists?.(cwd) === false) {
      throw new DirectoryRefused(`There is no folder at "${cwd}".`);
    }
    await emit(
      ThreadDirectorySet.create({
        channelId,
        ...(threadId === undefined ? {} : { threadId }),
        cwd,
      }),
      { correlationId: channelId },
    );
    await this.#folded(() => {
      const channel = this.#board.get(channelId);
      return (
        (threadId === undefined
          ? channel?.directory
          : channel?.directories[threadId]) === cwd
      );
    });
  }

  #threadRoot(channel: ChannelState, threadId: string | undefined): void {
    if (threadId === undefined) {
      return;
    }
    const root = channel.messages.find(
      (message) => message.messageId === threadId,
    );
    if (root === undefined) {
      throw new UnknownMessage(threadId);
    }
    if (root.threadId !== undefined) {
      throw new UnknownMessage(
        threadId,
        `Message "${threadId}" is a reply in thread "${root.threadId}"; reply in that thread instead.`,
      );
    }
  }

  #subscribed(bot: string, channel: ChannelState): void {
    if (!channel.bots.some((subscription) => subscription.bot === bot)) {
      throw new NotSubscribed(bot, channel.channelId);
    }
  }

  #target(
    bot: string,
    target: string,
  ): { channel: ChannelState; threadId?: string } {
    const channel = this.#board.get(target);
    if (channel !== undefined) {
      this.#subscribed(bot, channel);
      return { channel };
    }
    const root = this.#board.message(target);
    if (root === undefined) {
      throw new UnknownMessage(
        target,
        `"${target}" is neither a channel nor a thread.`,
      );
    }
    const inChannel = this.#channel(root.channelId);
    this.#subscribed(bot, inChannel);
    this.#threadRoot(inChannel, target);
    return { channel: inChannel, threadId: target };
  }

  /** Sends `content` as the bot session `runId` to a channel id or a thread id. */
  async sendMessage(
    runId: string,
    target: string,
    content: string,
    done?: true,
  ): Promise<void> {
    const session = this.sessionOf(runId);
    const { channel, threadId } = this.#target(session.bot, target);
    await this.#log.append(
      SendBotReply.create({
        channelId: channel.channelId,
        ...(threadId === undefined ? {} : { threadId }),
        runId,
        content,
        ...(done ? { done } : {}),
      }),
      this.#sessionLineage(session, runId),
    );
  }

  /** Sends `content` as the bot session `runId` into its own thread or channel. */
  async reply(runId: string, content: string, done?: true): Promise<void> {
    const { threadId, channelId } = this.sessionOf(runId);
    await this.sendMessage(runId, threadId ?? channelId, content, done);
  }

  /** A message in a channel the bot session `runId` is subscribed to. */
  getMessage(runId: string, messageId: string): BotChannelMessage {
    const session = this.sessionOf(runId);
    const message = this.#board.message(messageId);
    if (message === undefined) {
      throw new UnknownMessage(messageId);
    }
    this.#subscribed(session.bot, this.#channel(message.channelId));
    return this.forBot(message);
  }

  /** Up to `size` messages, oldest first: the latest, or the ones before `before`. */
  getMessages(
    runId: string,
    channelId: string,
    {
      threadId,
      before,
      size,
    }: { threadId?: string; before?: string; size: number },
  ): BotChannelMessage[] {
    const session = this.sessionOf(runId);
    const channel = this.#channel(channelId);
    this.#subscribed(session.bot, channel);
    this.#threadRoot(channel, threadId);
    const messages = conversation(channel.messages, threadId);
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
    const { channelId, threadId, runId, content, notice, attachments, done } =
      command.payload;
    const channel = this.#channel(channelId);
    const session = this.sessionOf(runId);
    this.#subscribed(session.bot, channel);
    this.#threadRoot(channel, threadId);
    const messageId = uuidv7();
    await this.#log.append(
      ChannelMessageSent.create({
        channelId,
        authorId: session.bot,
        messageId,
        ...(threadId === undefined ? {} : { threadId }),
        content,
        mentions: mentionsIn(channel, content),
        ...(notice ? { notice } : {}),
        ...(attachments?.length ? { attachments } : {}),
        ...(done ? { done } : {}),
      }),
      { ...this.#sessionLineage(session, runId), causationId: command.id },
    );
    return { channelId, messageId };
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
            ...(session.threadId === undefined
              ? {}
              : { threadId: session.threadId }),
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

  stopChannel(channelId: string, threadId?: string): { stopped: boolean } {
    this.#channel(channelId);
    return { stopped: this.#hosted().stopSession(channelId, threadId) };
  }

  toolsForRun(runId: string): readonly BotTool[] {
    const { bot, channelId } = this.sessionOf(runId);
    const def = this.#botIn(bot, channelId);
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
    const bot = this.#botIn(session.bot, session.channelId);
    if (bot === undefined) {
      throw new UnknownBot(session.bot);
    }
    const tool = bot.mcpTools.find(
      (candidate) => nameOfTool(candidate) === toolName,
    );
    if (tool === undefined) {
      throw new UnknownTool(bot.name, toolName);
    }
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
        ...(session.threadId === undefined
          ? {}
          : { threadId: session.threadId }),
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
    const { bot, channelId, threadId, lastMessageId } = run?.tags ?? {};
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
      ...(typeof threadId === "string" ? { threadId } : {}),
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

  #summary(channel: ChannelState, threadId?: string): ChannelSummary {
    const {
      running,
      queued,
      queuedMessageIds = [],
      activity,
    } = this.#status(channel.channelId, threadId);
    const messages = conversation(channel.messages, threadId);
    return {
      channelId: channel.channelId,
      name: channel.name,
      bots: [...channel.bots],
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

function isDirectoryAsk(message: ChannelMessage): boolean {
  return (
    message.authorId === SYSTEM_AUTHOR &&
    DirectoryAsked.safeParse(message.data).success
  );
}

function directoryAskedIn(
  channel: ChannelState,
  threadId: string | undefined,
): boolean {
  return conversation(channel.messages, threadId).some(isDirectoryAsk);
}

function mentionsIn(channel: ChannelState, content: string): string[] {
  return parseMentions(
    content,
    channel.bots.map(({ bot }) => bot),
  );
}

function sameSubscriptions(
  a: readonly Subscription[],
  b: readonly Subscription[],
): boolean {
  return (
    a.length === b.length &&
    a.every(
      (each, index) =>
        each.bot === b[index]!.bot && each.notify === b[index]!.notify,
    )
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
