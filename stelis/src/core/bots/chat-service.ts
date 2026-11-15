import { uuidv7 } from "uuidv7";
import type { z } from "zod";
import { AttachmentUrls } from "./attachment-urls.js";
import type { AttachmentSource, AttachmentStore } from "./ports.js";
import { reason } from "../../shared/reason.js";
import type { Attachment } from "./attachment.js";
import type { Envelope } from "../events/event.js";
import type { AppendOptions, EventLog } from "../events/event-log.js";
import type { Queries } from "../events/queries.js";
import { sendTool, type BotToolResult, type CommandRouter } from "../events/send-command.js";
import { toolName as nameOfTool } from "./bot.js";
import type { Emit } from "../runs/reaction.js";
import {
  ChatInChannel,
  ChatNotReady,
  NotAChatSession,
  UnknownBot,
  UnknownChannel,
  UnknownAttachment,
  UnknownChat,
  UnknownTool,
  UploadRefused,
} from "../runs/errors.js";
import type { RunState } from "../runs/run-fold.js";
import {
  ChannelBotsAssigned,
  ChannelCreated,
  ChannelDeleted,
  ChannelMessageReceived,
  ChatMessageReceived,
  ChatMessageSent,
  ChatOpened,
  ChatToolFinished,
  ChatToolStarted,
  SendBotReply,
} from "../system/stelis-events.js";
import { BOT_SESSION_RUN_TYPE } from "../system/stelis-runs.js";
import {
  botOrigin,
  type BotChatMessage,
  type BotDef,
  type BotTool,
  type ChatMessage,
} from "./bot.js";
import type { ChatBoard, ChatState } from "./chat-board.js";
import type { ChannelState } from "./channel.js";
import { readChatHistory, type ChatHistoryOptions, type ChatHistoryPage } from "./chat-history.js";
import type { NextMessageOptions, RunningSession } from "./bot-session-host.js";
import {
  DynamicBotError,
  type BotSettings,
  type DynamicBotRegistry,
  type DynamicBotInstance,
} from "./dynamic-bot-registry.js";

export interface ChatSessions {
  received(message: ChatMessage): void;
  nextMessage(
    chatId: string,
    runId: string,
    options?: NextMessageOptions,
  ): Promise<ChatMessage | undefined>;
  stopSession(chatId: string): boolean;
  done(chatId: string): boolean;
  status(chatId: string): {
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
  sessions: ChatSessions;
  runBoard: { get(runId: string): RunState | undefined };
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
  channelId?: string;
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

export interface ChannelSummary {
  channelId: string;
  name: string;
  bots: readonly string[];
  createdAt: string;
  messages: number;
  lastMessageId?: string;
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
  readonly #sessions: ChatSessions;
  readonly #runBoard: ChatServiceOptions["runBoard"];
  readonly #router: CommandRouter | undefined;
  readonly #queries: Queries | undefined;
  readonly #warn: (message: string) => void;
  readonly #foldTimeoutMs: number;
  readonly #sessionFinishedDelayMs: number;
  readonly #pendingNotices = new Map<string, ReturnType<typeof setTimeout>>();
  #unsubscribe: (() => void) | undefined;

  constructor(options: ChatServiceOptions) {
    this.#attachments = options.attachments;
    this.#attachmentUrls = options.attachmentUrls ?? new AttachmentUrls(options.attachments);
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

  async updateBotSettings(id: string, input: unknown): Promise<BotSettings> {
    if (!this.#botRegistry) {
      throw new DynamicBotError("no_bot_settings", `Bot "${id}" has no settings.`);
    }
    return this.#botRegistry.updateSettings(id, input);
  }

  async updateDynamicBot(name: string, input: unknown): Promise<DynamicBotInstance> {
    if (!this.#botRegistry) {
      throw new DynamicBotError("unknown_dynamic_bot", `Dynamic bot "${name}" does not exist.`);
    }
    return this.#botRegistry.update(name, input);
  }

  async createDynamicBot(input: unknown): Promise<DynamicBotInstance> {
    if (!this.#botRegistry) {
      throw new DynamicBotError(
        "unknown_bot_template",
        "This server has no dynamic bot templates.",
      );
    }
    return this.#botRegistry.create(input);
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

    this.#unsubscribe = this.#board.onEvent((event) => {
      if (ChatMessageReceived.is(event)) {
        const messages = this.#board.get(event.payload.chatId)?.messages ?? [];
        const message = messages[messages.length - 1];
        if (message?.messageId === event.payload.messageId) {
          this.#sessions.received(message);
        }
      }
      if (ChannelMessageReceived.is(event)) {
        for (const chatId of event.payload.chatIds) {
          const message = this.#board.get(chatId)?.messages.at(-1);
          if (message?.messageId === event.payload.messageId) {
            this.#sessions.received(message);
          }
        }
      }
    });
  }

  stop(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
    for (const timer of this.#pendingNotices.values()) {
      clearTimeout(timer);
    }
    this.#pendingNotices.clear();
  }

  async open(botId: string): Promise<{ chatId: string }> {
    const bot = this.#bot(botId);
    if (bot === undefined) {
      throw new UnknownBot(botId);
    }
    const chat = await this.#openChat(bot);
    return { chatId: chat.chatId };
  }

  async #openChat(bot: BotDef, causationId?: string, channelId?: string): Promise<ChatState> {
    const chatId = uuidv7();
    await this.#log.append(
      ChatOpened.create({ chatId, bot: bot.id, ...(channelId === undefined ? {} : { channelId }) }),
      {
        origin: botOrigin(bot.id),
        correlationId: chatId,
        causationId,
      },
    );
    await this.#folded(() => this.#board.get(chatId) !== undefined);
    return this.#board.get(chatId)!;
  }

  async receiveForBot(
    botId: string,
    content: string,
    causationId?: string,
    attachments?: Attachment[],
  ): Promise<{ chatId: string; messageId: string }> {
    const bot = this.#bot(botId);
    if (bot === undefined) {
      throw new UnknownBot(botId);
    }
    const chat =
      this.#board.forBot(botId).findLast((candidate) => candidate.channelId === undefined) ??
      (await this.#openChat(bot, causationId));
    const { messageId } = await this.receive(chat.chatId, content, causationId, attachments);
    return { chatId: chat.chatId, messageId };
  }

  list(bot?: string): ChatSummary[] {
    const chats = bot === undefined ? this.#board.all() : this.#board.forBot(bot);
    return chats.map((chat) => this.#summary(chat));
  }

  get(chatId: string): ChatSummary {
    return this.#summary(this.#chat(chatId));
  }

  messages(chatId: string, after?: string, from?: ChatMessage["from"]): ChatMessage[] {
    this.#chat(chatId);
    return this.#board.messagesAfter(chatId, after, from);
  }

  /** A file attached to one of the chat's messages, and where its bytes are kept. */
  attachment(chatId: string, attachmentId: string): Attachment & { path: string } {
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

  async receiveUpload(chatId: string, upload: ChatUpload): Promise<{ messageId: string }> {
    this.get(chatId);
    const attachments = await this.#attachments.write(upload.files);
    try {
      if (attachments.length === 0) {
        throw new UploadRefused("Attach at least one file.");
      }
      return await this.receive(chatId, upload.content, undefined, attachments);
    } catch (error) {
      await this.#attachments.remove(attachments);
      throw error;
    }
  }

  async receive(
    chatId: string,
    content: string,
    causationId?: string,
    attachments?: Attachment[],
  ): Promise<{ messageId: string }> {
    if (this.#unsubscribe === undefined) {
      throw new ChatNotReady();
    }
    const chat = this.#chat(chatId);
    if (chat.channelId !== undefined) {
      throw new ChatInChannel(chatId, chat.channelId);
    }
    if (this.#bot(chat.bot) === undefined) {
      throw new UnknownBot(chat.bot);
    }
    const messageId = uuidv7();
    await this.#log.append(
      ChatMessageReceived.create({
        chatId,
        bot: chat.bot,
        messageId,
        content,
        ...(attachments?.length ? { attachments } : {}),
      }),
      { origin: botOrigin(chat.bot), correlationId: chatId, causationId },
    );
    await this.#folded(() => this.#board.eventIdOf(messageId) !== undefined);
    return { messageId };
  }

  channels(): ChannelSummary[] {
    return this.#board.channels().map(channelSummary);
  }

  channel(channelId: string): ChannelSummary {
    return channelSummary(this.#channel(channelId));
  }

  channelMessages(channelId: string, after?: string): ChannelState["messages"] {
    const { messages } = this.#channel(channelId);
    const index = after === undefined ? -1 : messages.findIndex((m) => m.messageId === after);
    return messages.slice(index + 1);
  }

  async createChannel(
    { name, bots }: { name: string; bots: readonly string[] },
    emit: Emit,
  ): Promise<{ channelId: string }> {
    if (this.#board.channels().some((channel) => channel.name === name)) {
      throw new Error(`Channel "${name}" already exists.`);
    }
    const members = this.#knownBots(bots);
    const channelId = uuidv7();
    await emit(ChannelCreated.create({ channelId, name, bots: members }));
    await this.#folded(() => this.#board.channel(channelId) !== undefined);
    return { channelId };
  }

  async assignChannelBots(
    { channelId, bots }: { channelId: string; bots: readonly string[] },
    emit: Emit,
  ): Promise<{ channelId: string; bots: string[] }> {
    const channel = this.#channel(channelId);
    const members = this.#knownBots(bots);
    if (!sameBots(channel.bots, members)) {
      await emit(ChannelBotsAssigned.create({ channelId, bots: members }));
      await this.#folded(() => sameBots(this.#board.channel(channelId)?.bots ?? [], members));
    }
    return { channelId, bots: members };
  }

  async deleteChannel(
    { channelId }: { channelId: string },
    emit: Emit,
  ): Promise<{ channelId: string; stopped: number }> {
    this.#channel(channelId);
    await emit(ChannelDeleted.create({ channelId }));
    await this.#folded(() => this.#board.channel(channelId) === undefined);
    let stopped = 0;
    for (const chat of this.#board.all()) {
      if (chat.channelId === channelId && this.#sessions.stopSession(chat.chatId)) {
        stopped++;
      }
    }
    return { channelId, stopped };
  }

  async sendToChannel(
    channelId: string,
    content: string,
    emit: Emit,
    causationId: string,
    attachments?: Attachment[],
  ): Promise<{ channelId: string; messageId: string; chatIds: string[] }> {
    if (this.#unsubscribe === undefined) {
      throw new ChatNotReady();
    }
    const channel = this.#channel(channelId);
    const chatIds: string[] = [];
    for (const botId of channel.bots) {
      const bot = this.#bot(botId);
      if (bot === undefined) {
        this.#warn(`Channel "${channel.name}": bot "${botId}" is unavailable.`);
        continue;
      }
      const chat =
        this.#board.channelChat(channelId, botId) ??
        (await this.#openChat(bot, causationId, channelId));
      chatIds.push(chat.chatId);
    }
    if (chatIds.length === 0) {
      throw new Error(`Channel "${channel.name}" has no bots.`);
    }
    const messageId = uuidv7();
    await emit(
      ChannelMessageReceived.create({
        channelId,
        messageId,
        content,
        chatIds,
        ...(attachments?.length ? { attachments } : {}),
      }),
    );
    await this.#folded(() => this.#board.eventIdOf(messageId) !== undefined);
    return { channelId, messageId, chatIds };
  }

  #channel(channelId: string): ChannelState {
    const channel = this.#board.channel(channelId);
    if (channel === undefined) {
      throw new UnknownChannel(channelId);
    }
    return channel;
  }

  #knownBots(bots: readonly string[]): string[] {
    const members = [...new Set(bots)];
    for (const bot of members) {
      if (this.#bot(bot) === undefined) {
        throw new UnknownBot(bot);
      }
    }
    return members;
  }

  async say(chatId: string, runId: string, content: string): Promise<void> {
    const lineage = this.#sessionLineage(this.#chat(chatId), runId);
    await this.#log.append(SendBotReply.create({ chatId, runId, content }), lineage);
  }

  async deliverReply(
    command: Envelope<z.infer<typeof SendBotReply.schema>>,
  ): Promise<{ chatId: string; messageId: string }> {
    const { chatId, runId, content, notice, attachments } = command.payload;
    const chat = this.#chat(chatId);
    const messageId = uuidv7();
    await this.#log.append(
      ChatMessageSent.create({
        chatId,
        bot: chat.bot,
        messageId,
        content,
        ...(notice ? { notice } : {}),
        ...(attachments?.length ? { attachments } : {}),
      }),
      { ...this.#sessionLineage(chat, runId), causationId: command.id },
    );
    return { chatId, messageId };
  }

  /** Shows `text` as the chat's status while `runId` runs; undefined clears it. */
  activity(chatId: string, runId: string, text: string | undefined): { shown: boolean } {
    const chat = this.#chat(chatId);
    return { shown: this.#sessions.activity(chat.chatId, runId, text) };
  }

  async done(
    chatId: string,
    runId: string,
    deferDone?: (finish: () => void) => void,
  ): Promise<{ done: boolean }> {
    const chat = this.#chat(chatId);
    const lineage = this.#sessionLineage(chat, runId);
    const running = () => this.#sessions.status(chatId).running === runId;
    if (!running()) {
      return { done: false };
    }
    this.#noticeIfSilent(chatId, runId, lineage);
    if (deferDone) {
      deferDone(() => {
        if (running()) {
          this.#sessions.done(chatId);
        }
      });
      return { done: true };
    }
    return { done: this.#sessions.done(chatId) };
  }

  #noticeIfSilent(chatId: string, runId: string, lineage: AppendOptions): void {
    if (this.#pendingNotices.has(runId)) {
      return;
    }
    const timer = setTimeout(() => {
      this.#pendingNotices.delete(runId);
      const replied = this.#board
        .get(chatId)
        ?.messages.some((message) => message.from === "bot" && message.runId === runId);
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
          this.#warn(`Bot session "${runId}" could not post its notice: ${reason(err)}`);
        });
    }, this.#sessionFinishedDelayMs);
    this.#pendingNotices.set(runId, timer);
  }

  /**
   * The next message after `after` from the requested side, the chat's status
   * once it differs from `status`, or `pending` when the wait elapses. Naming the
   * running session as `runId` hands it the next queued user message instead.
   */
  async wait(chatId: string, options: ChatWaitOptions = {}): Promise<ChatWaitResult> {
    const chat = this.#chat(chatId);
    const { signal, timeoutMs } = options;

    if (options.runId !== undefined) {
      const running = this.#sessions.status(chatId).running;
      if (running !== options.runId) {
        throw new NotAChatSession(chatId, options.runId);
      }
      const message = await this.#sessions.nextMessage(chatId, options.runId, {
        signal,
        timeoutMs,
      });
      return message === undefined ? { pending: true } : { message };
    }

    const check = (): ChatWaitResult | undefined => {
      const [message] = this.#board.messagesAfter(chat.chatId, options.after, options.from);
      if (message !== undefined) {
        return { message };
      }
      if (options.status !== undefined) {
        const { running } = this.#sessions.status(chatId);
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
      const unsubscribeSessions = this.#sessions.onChange(recheck);
      signal?.addEventListener("abort", onAbort, { once: true });
      if (timeoutMs !== undefined) {
        timer = setTimeout(() => settle({ pending: true }), timeoutMs);
      }
    });
  }

  stopChat(chatId: string): { stopped: boolean } {
    this.#chat(chatId);
    return { stopped: this.#sessions.stopSession(chatId) };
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
    const tool = bot.mcpTools.find((candidate) => nameOfTool(candidate) === toolName);
    if (tool === undefined) {
      throw new UnknownTool(bot.name, toolName);
    }
    const lineage = this.#sessionLineage(chat, runId);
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

  sessionForChat(chatId: string, runId: string): { lastMessageId?: string } {
    const chat = this.#chat(chatId);
    const running = this.#sessions.session(runId);
    if (running !== undefined && running.chatId === chat.chatId) {
      return running;
    }
    const run = this.#runBoard.get(runId);
    if (run?.runType === BOT_SESSION_RUN_TYPE && run.tags["chatId"] === chat.chatId) {
      const lastUser = chat.messages.findLast((message) => message.from === "user");
      return lastUser === undefined ? {} : { lastMessageId: lastUser.messageId };
    }
    throw new NotAChatSession(chat.chatId, runId);
  }

  #sessionLineage(chat: ChatState, runId: string) {
    const { lastMessageId } = this.sessionForChat(chat.chatId, runId);
    return {
      origin: botOrigin(chat.bot),
      runId,
      correlationId: chat.chatId,
      causationId: lastMessageId === undefined ? undefined : this.#board.eventIdOf(lastMessageId),
    };
  }

  #summary(chat: ChatState): ChatSummary {
    const {
      running,
      queued,
      queuedMessageIds = [],
      waitingForMessage = false,
      activity,
    } = this.#sessions.status(chat.chatId);
    return {
      chatId: chat.chatId,
      bot: chat.bot,
      ...(chat.channelId === undefined ? {} : { channelId: chat.channelId }),
      openedAt: chat.openedAt.toISOString(),
      status: running === undefined ? "idle" : "running",
      ...(running === undefined ? {} : { running }),
      waitingForMessage,
      ...(activity === undefined ? {} : { activity }),
      queued,
      queuedMessageIds,
      messages: chat.messages.length,
      ...(chat.messages.length === 0
        ? {}
        : { lastMessageId: chat.messages[chat.messages.length - 1]!.messageId }),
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
  return text.length > TOOL_OUTPUT_LIMIT ? `${text.slice(0, TOOL_OUTPUT_LIMIT - 1)}…` : text;
}

function channelSummary(channel: ChannelState): ChannelSummary {
  const last = channel.messages.at(-1);
  return {
    channelId: channel.channelId,
    name: channel.name,
    bots: channel.bots,
    createdAt: channel.createdAt.toISOString(),
    messages: channel.messages.length,
    ...(last === undefined ? {} : { lastMessageId: last.messageId }),
  };
}

function sameBots(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((bot, index) => b[index] === bot);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
