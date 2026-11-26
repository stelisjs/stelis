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
import { toolName as nameOfTool } from "../definitions/bot.js";
import type { Emit } from "../../runs/definitions/reaction.js";
import {
  BotsHostedElsewhere,
  ChatNotReady,
  NotAChatSession,
  UnknownBot,
  UnknownAttachment,
  UnknownChat,
  UnknownChatMessage,
  UnknownTool,
  UploadRefused,
} from "../errors/bot-errors.js";
import { isTerminal, type RunState } from "../../runs/projections/run-fold.js";
import {
  ChatMessageReceived,
  ChatMessageSent,
  ChatOpened,
  ChatSessionReset,
  ChatSystemMessagePosted,
  ChatToolFinished,
  ChatToolStarted,
} from "../../system/events/stelis-events.js";
import { SendBotReply } from "../../system/commands/stelis-commands.js";
import { BOT_SESSION_RUN_TYPE } from "../../system/definitions/stelis-runs.js";
import {
  botOrigin,
  type BotChatMessage,
  type BotDef,
  type BotTool,
  type ChatMessage,
} from "../definitions/bot.js";
import type { ChatBoard } from "./chat-board.js";
import {
  conversation,
  currentSession,
  type ChatState,
} from "../projections/chat-fold.js";
import {
  readChatHistory,
  type ChatHistoryOptions,
  type ChatHistoryPage,
} from "../projections/chat-history.js";
import type { NextMessageOptions, RunningSession } from "./bot-session-host.js";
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
  received(message: ChatMessage): void;
  nextMessage(
    chatId: string,
    runId: string,
    options?: NextMessageOptions,
  ): Promise<ChatMessage | undefined>;
  stopSession(chatId: string, threadId?: string): boolean;
  done(chatId: string, threadId?: string): boolean;
  status(
    chatId: string,
    threadId?: string,
  ): {
    running?: string;
    queued: number;
    queuedMessageIds?: string[];
    waitingForMessage?: boolean;
    activity?: string;
  };
  activity(chatId: string, runId: string, text: string | undefined): boolean;
  session(runId: string): RunningSession | undefined;
  onChange(listener: () => void): () => void;
}

export interface ChatServiceOptions {
  attachments: AttachmentStore;
  attachmentUrls?: AttachmentUrls;
  log: EventLog;
  board: ChatBoard;
  bots: readonly BotDef[];
  botRegistry?: DynamicBotRegistry;
  /** Without it, the bots run in another process and a chat's status comes from `runBoard`. */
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

export type ChatStatus = "idle" | "running";

export interface ChatSummary {
  chatId: string;
  bot: string;
  openedAt: string;
  status: ChatStatus;
  running?: string;
  /** The running bot is listening for the next user message. */
  waitingForMessage: boolean;
  /** What the running bot reports it is doing, such as the tool it is calling. */
  activity?: string;
  queued: number;
  queuedMessageIds: string[];
  messages: number;
  lastMessageId?: string;
}

export interface ChatReceiveOptions {
  attachments?: Attachment[];
  emit?: Emit;
  threadId?: string;
}

export interface ChatWaitOptions {
  after?: string;
  from?: ChatMessage["from"];
  runId?: string;
  status?: ChatStatus;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export type ChatWaitResult =
  | { message: ChatMessage }
  | { status: ChatStatus; running?: string }
  | { pending: true };

const DEFAULT_FOLD_TIMEOUT_MS = 5_000;
const DEFAULT_SESSION_FINISHED_DELAY_MS = 5_000;
export class ChatService {
  readonly #attachments: AttachmentStore;
  readonly #attachmentUrls: AttachmentUrls;
  readonly #botRegistry: DynamicBotRegistry | undefined;
  readonly #log: EventLog;
  readonly #board: ChatBoard;
  readonly #bots = new Map<string, BotDef>();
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
    this.#botRegistry = options.botRegistry;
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

  async previewDynamicBot(input: unknown, stelisUrl: string) {
    if (!this.#botRegistry) {
      throw new DynamicBotError(
        "unknown_bot_template",
        "This server has no dynamic bot templates.",
      );
    }
    return this.#botRegistry.preview(input, stelisUrl);
  }

  #bot(id: string): BotDef | undefined {
    return this.#botRegistry?.get(id) ?? this.#bots.get(id);
  }

  start(): void {
    if (this.#unsubscribe) {
      throw new Error("ChatService is already started.");
    }
    const sessions = this.#hosted();
    this.#unsubscribe = this.#board.onEvent((event) => {
      if (ChatMessageReceived.is(event)) {
        const messages = this.#board.get(event.payload.chatId)?.messages ?? [];
        const message = messages[messages.length - 1];
        if (message?.messageId === event.payload.messageId) {
          sessions.received(message);
        }
      }
    });
  }

  #hosted(): ChatSessions {
    if (this.#sessions === undefined) {
      throw new BotsHostedElsewhere();
    }
    return this.#sessions;
  }

  #status(chatId: string, threadId?: string): SessionStatus {
    if (this.#sessions !== undefined) {
      return this.#sessions.status(chatId, threadId);
    }
    const running = this.#runBoard
      .all()
      .findLast(
        (run) =>
          run.runType === BOT_SESSION_RUN_TYPE &&
          run.tags["chatId"] === chatId &&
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

  /** Without `emit`, the chat's events are appended as the bot's own. */
  async open(botId: string, emit?: Emit): Promise<{ chatId: string }> {
    const bot = this.#bot(botId);
    if (bot === undefined) {
      throw new UnknownBot(botId);
    }
    const chat = await this.#openChat(bot, emit);
    return { chatId: chat.chatId };
  }

  async #openChat(bot: BotDef, emit?: Emit): Promise<ChatState> {
    const chatId = uuidv7();
    await (emit ?? this.#asBot(bot.id))(
      ChatOpened.create({ chatId, bot: bot.id }),
      {
        correlationId: chatId,
      },
    );
    await this.#folded(() => this.#board.get(chatId) !== undefined);
    return this.#board.get(chatId)!;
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

  async receiveForBot(
    botId: string,
    content: string,
    attachments?: Attachment[],
    emit?: Emit,
  ): Promise<{ chatId: string; messageId: string }> {
    const bot = this.#bot(botId);
    if (bot === undefined) {
      throw new UnknownBot(botId);
    }
    const chat =
      this.#board.forBot(botId).at(-1) ?? (await this.#openChat(bot, emit));
    const { messageId } = await this.receive(chat.chatId, content, {
      attachments,
      emit,
    });
    return { chatId: chat.chatId, messageId };
  }

  /** A bot message at the top level of the chat, with no session to answer it. */
  async post(
    botId: string,
    content: string,
    { chatId, emit }: { chatId?: string; emit?: Emit } = {},
  ): Promise<{ chatId: string; messageId: string }> {
    const bot = this.#bot(botId);
    if (bot === undefined) {
      throw new UnknownBot(botId);
    }
    const chat =
      chatId === undefined
        ? (this.#board.forBot(botId).at(-1) ??
          (await this.#openChat(bot, emit)))
        : this.#chat(chatId);
    if (chat.bot !== botId) {
      throw new Error(
        `Chat "${chat.chatId}" does not belong to bot "${botId}".`,
      );
    }
    const messageId = uuidv7();
    await (emit ?? this.#asBot(botId))(
      ChatMessageSent.create({
        chatId: chat.chatId,
        bot: botId,
        messageId,
        content,
      }),
      { correlationId: chat.chatId },
    );
    await this.#folded(() => this.#board.eventIdOf(messageId) !== undefined);
    return { chatId: chat.chatId, messageId };
  }

  async postSystem(
    chatId: string,
    content: string,
    {
      threadId,
      data,
      emit,
    }: { threadId?: string; data?: Record<string, unknown>; emit?: Emit } = {},
  ): Promise<{ chatId: string; messageId: string }> {
    const chat = this.#chat(chatId);
    this.#threadRoot(chat, threadId);
    const messageId = uuidv7();
    await (emit ?? this.#asBot(chat.bot))(
      ChatSystemMessagePosted.create({
        chatId,
        bot: chat.bot,
        messageId,
        ...(threadId === undefined ? {} : { threadId }),
        content,
        ...(data === undefined ? {} : { data }),
      }),
      { correlationId: chatId },
    );
    await this.#folded(() => this.#board.eventIdOf(messageId) !== undefined);
    return { chatId, messageId };
  }

  /** The bot's chat that holds message `messageId`. */
  chatOf(bot: string, messageId: string): string {
    const chat = this.#board
      .forBot(bot)
      .find((candidate) =>
        candidate.messages.some((message) => message.messageId === messageId),
      );
    if (chat === undefined) {
      throw new UnknownChatMessage(
        messageId,
        `Bot "${bot}" has no message "${messageId}".`,
      );
    }
    return chat.chatId;
  }

  list(bot?: string): ChatSummary[] {
    const chats =
      bot === undefined ? this.#board.all() : this.#board.forBot(bot);
    return chats.map((chat) => this.#summary(chat));
  }

  get(chatId: string, threadId?: string): ChatSummary {
    return this.#summary(this.#chat(chatId), threadId);
  }

  messages(
    chatId: string,
    after?: string,
    from?: ChatMessage["from"],
    threadId?: string,
  ): ChatMessage[] {
    this.#chat(chatId);
    return this.#board.messagesAfter(chatId, { after, from, threadId });
  }

  /** A file attached to one of the chat's messages, and where its bytes are kept. */
  attachment(
    chatId: string,
    attachmentId: string,
  ): Attachment & { path: string } {
    const attachment = this.#chat(chatId)
      .messages.flatMap((message) => message.attachments ?? [])
      .find((file) => file.attachmentId === attachmentId);
    if (attachment === undefined) {
      throw new UnknownAttachment();
    }
    return { ...attachment, path: this.#attachments.path(attachmentId) };
  }

  /** The message as a bot session reads it: each attachment with its local path and URL. */
  forBot(message: ChatMessage): BotChatMessage {
    return this.#attachmentUrls.forBot(message);
  }

  history(chatId: string, options: ChatHistoryOptions = {}): ChatHistoryPage {
    return readChatHistory(this.#chat(chatId).messages, options);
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
    chatId: string,
    content: string,
    { attachments, emit, threadId }: ChatReceiveOptions = {},
  ): Promise<{ messageId: string }> {
    this.#hosted();
    if (this.#unsubscribe === undefined) {
      throw new ChatNotReady();
    }
    const chat = this.#chat(chatId);
    if (this.#bot(chat.bot) === undefined) {
      throw new UnknownBot(chat.bot);
    }
    this.#threadRoot(chat, threadId);
    if (attachments?.length) {
      await this.#attachments.fetch?.(attachments);
    }
    const messageId = uuidv7();
    await (emit ?? this.#asBot(chat.bot))(
      ChatMessageReceived.create({
        chatId,
        bot: chat.bot,
        messageId,
        ...(threadId === undefined ? {} : { threadId }),
        content,
        ...(attachments?.length ? { attachments } : {}),
      }),
      { correlationId: chatId },
    );
    await this.#folded(() => this.#board.eventIdOf(messageId) !== undefined);
    return { messageId };
  }

  /** Makes the next top-level message start a new agent conversation, if any message came since the last reset. */
  async resetSession(chatId: string, emit: Emit): Promise<{ reset: boolean }> {
    const chat = this.#chat(chatId);
    if (currentSession(chat).length === 0) {
      return { reset: false };
    }
    await emit(ChatSessionReset.create({ chatId, bot: chat.bot }), {
      correlationId: chatId,
    });
    await this.#folded(() => this.#chat(chatId).resetAt > chat.resetAt);
    return { reset: true };
  }

  #threadRoot(chat: ChatState, threadId: string | undefined): void {
    if (threadId === undefined) {
      return;
    }
    const root = chat.messages.find(
      (message) => message.messageId === threadId,
    );
    if (root === undefined) {
      throw new UnknownChatMessage(threadId);
    }
    if (root.threadId !== undefined) {
      throw new UnknownChatMessage(
        threadId,
        `Message "${threadId}" is a reply in thread "${root.threadId}"; reply in that thread instead.`,
      );
    }
  }

  async say(chatId: string, runId: string, content: string): Promise<void> {
    const lineage = this.#sessionLineage(this.#chat(chatId), runId);
    await this.#log.append(
      SendBotReply.create({ chatId, runId, content }),
      lineage,
    );
  }

  async deliverReply(
    command: Envelope<z.infer<typeof SendBotReply.schema>>,
  ): Promise<{ chatId: string; messageId: string }> {
    const { chatId, runId, content, notice, attachments } = command.payload;
    const chat = this.#chat(chatId);
    const { threadId } = this.sessionForChat(chatId, runId);
    const messageId = uuidv7();
    await this.#log.append(
      ChatMessageSent.create({
        chatId,
        bot: chat.bot,
        messageId,
        ...(threadId === undefined ? {} : { threadId }),
        content,
        ...(notice ? { notice } : {}),
        ...(attachments?.length ? { attachments } : {}),
      }),
      { ...this.#sessionLineage(chat, runId), causationId: command.id },
    );
    return { chatId, messageId };
  }

  /** Shows `text` as the chat's status while `runId` runs; undefined clears it. */
  activity(
    chatId: string,
    runId: string,
    text: string | undefined,
  ): { shown: boolean } {
    const chat = this.#chat(chatId);
    return { shown: this.#hosted().activity(chat.chatId, runId, text) };
  }

  async done(
    chatId: string,
    runId: string,
    deferDone?: (finish: () => void) => void,
  ): Promise<{ done: boolean }> {
    const sessions = this.#hosted();
    const chat = this.#chat(chatId);
    const lineage = this.#sessionLineage(chat, runId);
    const { threadId } = this.sessionForChat(chatId, runId);
    const running = () => sessions.status(chatId, threadId).running === runId;
    if (!running()) {
      return { done: false };
    }
    this.#noticeIfSilent(chatId, runId, lineage);
    if (deferDone) {
      deferDone(() => {
        if (running()) {
          sessions.done(chatId, threadId);
        }
      });
      return { done: true };
    }
    return { done: sessions.done(chatId, threadId) };
  }

  #noticeIfSilent(chatId: string, runId: string, lineage: AppendOptions): void {
    if (this.#pendingNotices.has(runId)) {
      return;
    }
    const timer = setTimeout(() => {
      this.#pendingNotices.delete(runId);
      const replied = this.#board
        .get(chatId)
        ?.messages.some(
          (message) => message.from === "bot" && message.runId === runId,
        );
      if (replied) {
        return;
      }
      this.#log
        .append(
          SendBotReply.create({
            chatId,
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
   * The next message after `after` from the requested side, the chat's status
   * once it differs from `status`, or `pending` when the wait elapses. Naming the
   * running session as `runId` hands it the next queued user message instead.
   */
  async wait(
    chatId: string,
    options: ChatWaitOptions = {},
  ): Promise<ChatWaitResult> {
    const chat = this.#chat(chatId);
    const { signal, timeoutMs } = options;

    if (options.runId !== undefined) {
      const sessions = this.#hosted();
      const threadId = sessions.session(options.runId)?.threadId;
      const running = sessions.status(chatId, threadId).running;
      if (running !== options.runId) {
        throw new NotAChatSession(chatId, options.runId);
      }
      const message = await sessions.nextMessage(chatId, options.runId, {
        signal,
        timeoutMs,
      });
      return message === undefined ? { pending: true } : { message };
    }

    const check = (): ChatWaitResult | undefined => {
      const [message] = this.#board.messagesAfter(chat.chatId, {
        after: options.after,
        from: options.from,
      });
      if (message !== undefined) {
        return { message };
      }
      if (options.status !== undefined) {
        const { running } = this.#status(chatId);
        const status: ChatStatus = running === undefined ? "idle" : "running";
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

    return new Promise<ChatWaitResult>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const settle = (result: ChatWaitResult) => {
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

  stopChat(chatId: string, threadId?: string): { stopped: boolean } {
    this.#chat(chatId);
    return { stopped: this.#hosted().stopSession(chatId, threadId) };
  }

  toolsForChat(chatId: string): readonly BotTool[] {
    const chat = this.#chat(chatId);
    const bot = this.#bot(chat.bot);
    if (bot === undefined) {
      throw new UnknownBot(chat.bot);
    }
    return bot.mcpTools;
  }

  /**
   * Sends a tool's command on the session's behalf and resolves with the
   * command outcome, or answers a query tool with its result. Refuses tools the bot does not list and input the
   * tool's schema rejects, with the issues.
   */
  async runTool(
    chatId: string,
    runId: string,
    toolName: string,
    input: unknown,
    signal: AbortSignal,
  ): Promise<BotToolResult> {
    const chat = this.#chat(chatId);
    const bot = this.#bot(chat.bot);
    if (bot === undefined) {
      throw new UnknownBot(chat.bot);
    }
    const tool = bot.mcpTools.find(
      (candidate) => nameOfTool(candidate) === toolName,
    );
    if (tool === undefined) {
      throw new UnknownTool(bot.name, toolName);
    }
    const lineage = this.#sessionLineage(chat, runId);
    const { threadId } = this.sessionForChat(chatId, runId);
    const router = this.#router;
    if (router === undefined) {
      throw new Error("This server has no command router for bot tools.");
    }

    const callId = uuidv7();
    const startedAt = Date.now();
    await this.#log.append(
      ChatToolStarted.create({
        chatId: chat.chatId,
        bot: chat.bot,
        ...(threadId === undefined ? {} : { threadId }),
        callId,
        tool: toolName,
        summary: toolName,
        ...(isRecord(input) ? { input } : {}),
      }),
      lineage,
    );
    const finished = (result: { output?: string; error?: string }) =>
      this.#log.append(
        ChatToolFinished.create({
          chatId: chat.chatId,
          bot: chat.bot,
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

  #chat(chatId: string): ChatState {
    const chat = this.#board.get(chatId);
    if (chat === undefined) {
      throw new UnknownChat(chatId);
    }
    return chat;
  }

  sessionForChat(
    chatId: string,
    runId: string,
  ): { lastMessageId?: string; threadId?: string } {
    const chat = this.#chat(chatId);
    const running = this.#sessions?.session(runId);
    if (running !== undefined && running.chatId === chat.chatId) {
      return running;
    }
    const run = this.#runBoard.get(runId);
    if (
      run?.runType === BOT_SESSION_RUN_TYPE &&
      run.tags["chatId"] === chat.chatId
    ) {
      const recorded = run.tags["threadId"];
      const threadId = typeof recorded === "string" ? recorded : undefined;
      const lastUser = conversation(chat.messages, threadId).findLast(
        (message) => message.from === "user",
      );
      return {
        ...(threadId === undefined ? {} : { threadId }),
        ...(lastUser === undefined
          ? {}
          : { lastMessageId: lastUser.messageId }),
      };
    }
    throw new NotAChatSession(chat.chatId, runId);
  }

  #sessionLineage(chat: ChatState, runId: string) {
    const { lastMessageId } = this.sessionForChat(chat.chatId, runId);
    return {
      origin: botOrigin(chat.bot),
      runId,
      correlationId: chat.chatId,
      causationId:
        lastMessageId === undefined
          ? undefined
          : this.#board.eventIdOf(lastMessageId),
    };
  }

  #summary(chat: ChatState, threadId?: string): ChatSummary {
    const {
      running,
      queued,
      queuedMessageIds = [],
      waitingForMessage = false,
      activity,
    } = this.#status(chat.chatId, threadId);
    const messages = conversation(chat.messages, threadId);
    return {
      chatId: chat.chatId,
      bot: chat.bot,
      openedAt: chat.openedAt.toISOString(),
      status: running === undefined ? "idle" : "running",
      ...(running === undefined ? {} : { running }),
      waitingForMessage,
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
        this.#warn("ChatBoard did not fold an append in time.");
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

const TOOL_OUTPUT_LIMIT = 4_000;

function clip(text: string): string {
  return text.length > TOOL_OUTPUT_LIMIT
    ? `${text.slice(0, TOOL_OUTPUT_LIMIT - 1)}…`
    : text;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
