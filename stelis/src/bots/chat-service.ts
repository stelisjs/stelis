// The operations behind the chat endpoints, and the binding between the chat
// events and everything around them: a received message reaches the session
// host, a connection's message opens or continues a chat, and a bot's message on
// a Discord-backed chat is delivered there. Every message in both directions is
// an event in the log first; this file reacts to the log, never in front of it.

import { uuidv7 } from "uuidv7";
import { z } from "zod";
import type { Connector, ConnectorTriggerDef } from "../connectors/connector.js";
import { isCommandDef, type CommandOutcome } from "../event-store/command.js";
import type { Envelope } from "../event-store/event.js";
import type { EventLog } from "../event-store/event-log.js";
import {
  ChatNotReady,
  NotAChatSession,
  ToolInputError,
  UnknownBot,
  UnknownChat,
  UnknownTool,
} from "../tasks/errors.js";
import type { TaskState } from "../tasks/task-fold.js";
import type { WorkflowInstance } from "../tasks/workflow-router.js";
import {
  ChatMessageReceived,
  ChatMessageSent,
  ChatOpened,
  type ChatChannel,
} from "../stelisEvents.js";
import { BOT_SESSION_TASK_TYPE } from "../stelisTasks.js";
import { botOrigin, parseToolInput, type BotDef, type BotTool, type ChatMessage } from "./bot.js";
import type { ChatBoard, ChatState } from "./chat-board.js";
import { readChatHistory, type ChatHistoryOptions, type ChatHistoryPage } from "./chat-history.js";
import type { NextMessageOptions, RunningSession } from "./bot-session-host.js";
import {
  DynamicBotError,
  type DynamicBotRegistry,
  type DynamicBotInstance,
} from "./dynamic-bot-registry.js";
import { reason } from "../client/http.js";

// What the service needs of the session host.
export interface ChatSessions {
  received(message: ChatMessage): void;
  nextMessage(
    chatId: string,
    taskId: string,
    options?: NextMessageOptions,
  ): Promise<ChatMessage | undefined>;
  stopSession(chatId: string): boolean;
  done(chatId: string): boolean;
  status(chatId: string): {
    running?: string;
    queued: number;
    queuedMessageIds?: string[];
    waitingForMessage?: boolean;
  };
  session(taskId: string): RunningSession | undefined;
  onChange(listener: () => void): () => void;
}

// What the service needs of the router: a command outcome or the workflow
// instance a command spawned.
export interface ChatWorkflows {
  awaitCommand(command: Envelope, signal: AbortSignal): Promise<CommandOutcome>;
  instanceFor(triggerEventId: string, signal: AbortSignal): Promise<WorkflowInstance | undefined>;
}

export interface ChatServiceOptions {
  log: EventLog;
  board: ChatBoard;
  bots: readonly BotDef[];
  botRegistry?: DynamicBotRegistry;
  sessions: ChatSessions;
  taskBoard: { get(taskId: string): TaskState | undefined };
  workflows?: ChatWorkflows;
  connectors?: readonly Connector[];
  warn?(message: string): void;
  // How long an append gets to fold into the board before the call reports
  // it anyway.
  foldTimeoutMs?: number;
  // Discord's message length ceiling; a longer message is sent in pieces.
  deliveryLimit?: number;
}

export type BotToolResult =
  | { commandId: string; workflowId: string }
  | ({ commandId: string } & Omit<CommandOutcome, "command">);

export type ChatStatus = "idle" | "running";

export interface ChatSummary {
  chatId: string;
  bot: string;
  channel: ChatChannel;
  openedAt: string;
  status: ChatStatus;
  // The running session's task id, while one runs.
  running?: string;
  /** The running bot is listening for the next user message. */
  waitingForMessage: boolean;
  queued: number;
  // Received while the session runs; the next session starts with them.
  queuedMessageIds: string[];
  messages: number;
  lastMessageId?: string;
}

export interface ChatWaitOptions {
  // The message the caller already has; the wait resolves on the one after it.
  after?: string;
  from?: ChatMessage["from"];
  // Names the running session asking for its next message, which takes the
  // message off the chat's queue rather than merely observing it.
  taskId?: string;
  // The status the caller last saw; the wait also resolves when it changes.
  status?: ChatStatus;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export type ChatWaitResult =
  { message: ChatMessage } | { status: ChatStatus; running?: string } | { pending: true };

const DEFAULT_FOLD_TIMEOUT_MS = 5_000;
const DEFAULT_DELIVERY_LIMIT = 2_000;

// The fields a connection's message must carry to open or continue a chat.
const connectionMessage = z.object({
  channelId: z.string(),
  authorId: z.string(),
  content: z.string(),
  author: z
    .object({
      username: z.string().optional(),
      globalName: z.string().optional(),
      displayName: z.string().optional(),
    })
    .optional(),
});

export class ChatService {
  readonly #botRegistry: DynamicBotRegistry | undefined;
  readonly #log: EventLog;
  readonly #board: ChatBoard;
  readonly #bots = new Map<string, BotDef>();
  readonly #sessions: ChatSessions;
  readonly #taskBoard: ChatServiceOptions["taskBoard"];
  readonly #workflows: ChatWorkflows | undefined;
  readonly #connectors = new Map<string, Connector>();
  readonly #connections = new Map<string, { bot: BotDef; trigger: ConnectorTriggerDef }>();
  readonly #warn: (message: string) => void;
  readonly #foldTimeoutMs: number;
  readonly #deliveryLimit: number;
  #controller: AbortController | undefined;
  #unsubscribe: (() => void) | undefined;

  constructor(options: ChatServiceOptions) {
    this.#botRegistry = options.botRegistry;
    this.#log = options.log;
    this.#board = options.board;
    this.#sessions = options.sessions;
    this.#taskBoard = options.taskBoard;
    this.#workflows = options.workflows;
    this.#warn = options.warn ?? (() => {});
    this.#foldTimeoutMs = options.foldTimeoutMs ?? DEFAULT_FOLD_TIMEOUT_MS;
    this.#deliveryLimit = options.deliveryLimit ?? DEFAULT_DELIVERY_LIMIT;
    for (const bot of options.bots) {
      this.#bots.set(bot.id, bot);
      for (const trigger of bot.connections) this.#connections.set(trigger.name, { bot, trigger });
    }
    for (const connector of options.connectors ?? []) this.#connectors.set(connector.id, connector);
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

  async updateDynamicBot(name: string, input: unknown): Promise<DynamicBotInstance> {
    if (!this.#botRegistry)
      throw new DynamicBotError(
        404,
        "unknown_dynamic_bot",
        `Dynamic bot "${name}" does not exist.`,
      );
    return this.#botRegistry.update(name, input);
  }

  async createDynamicBot(input: unknown): Promise<DynamicBotInstance> {
    if (!this.#botRegistry) {
      throw new DynamicBotError(
        404,
        "unknown_bot_template",
        "This server has no dynamic bot templates.",
      );
    }
    return this.#botRegistry.create(input);
  }

  async previewDynamicBot(input: unknown, stelisUrl: string) {
    if (!this.#botRegistry)
      throw new DynamicBotError(
        404,
        "unknown_bot_template",
        "This server has no dynamic bot templates.",
      );
    return this.#botRegistry.preview(input, stelisUrl);
  }

  #bot(id: string): BotDef | undefined {
    return this.#botRegistry?.get(id) ?? this.#bots.get(id);
  }

  /**
   * Reacts to the log from here on: chat events through the board, connection
   * messages through a live tail starting where the board's replay ended, so
   * nothing in history opens a session.
   */
  start(): void {
    if (this.#controller) throw new Error("ChatService is already started.");
    const controller = new AbortController();
    this.#controller = controller;

    this.#unsubscribe = this.#board.onEvent((event) => {
      if (ChatMessageReceived.is(event)) {
        const messages = this.#board.get(event.payload.chatId)?.messages ?? [];
        const message = messages[messages.length - 1];
        if (message?.messageId === event.payload.messageId) this.#sessions.received(message);
      } else if (ChatMessageSent.is(event)) {
        void this.#deliver(event.payload.chatId, event.payload.content);
      }
    });

    if (this.#connections.size > 0) {
      void this.#followConnections(controller.signal).catch((err: unknown) => {
        this.#warn(`Chat connections tail stopped: ${reason(err)}`);
      });
    }
  }

  stop(): void {
    this.#controller?.abort();
    this.#controller = undefined;
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
  }

  async #followConnections(signal: AbortSignal): Promise<void> {
    const events = this.#log.readThenLive({
      types: [...this.#connections.keys()],
      fromPosition: this.#board.position,
      signal,
    });
    for await (const event of events) {
      try {
        await this.#receiveFromConnection(event);
      } catch (err) {
        this.#warn(`Chat message from "${event.origin}" was not taken: ${reason(err)}`);
      }
    }
  }

  async #receiveFromConnection(event: Envelope): Promise<void> {
    const connection = this.#connections.get(event.type);
    if (connection === undefined) return;
    const parsed = connectionMessage.safeParse(event.payload);
    if (!parsed.success) {
      this.#warn(`Connection event "${event.type}" does not carry a chat message; ignored.`);
      return;
    }
    const { channelId, authorId, author, content } = parsed.data;
    const { connectionId } = connection.trigger.source;
    const chat =
      this.#board.forDiscordChannel(connectionId, channelId) ??
      (await this.#openChat(
        connection.bot,
        { kind: "discord", connectionId, channelId },
        event.id,
      ));
    const name = author?.displayName ?? author?.globalName ?? author?.username;
    await this.receive(
      chat.chatId,
      content,
      { id: authorId, ...(name === undefined ? {} : { name }) },
      event.id,
    );
  }

  // Mints the chat id and records the open; resolves once the board shows it.
  async open(botId: string, channel: ChatChannel = { kind: "api" }): Promise<{ chatId: string }> {
    const bot = this.#bot(botId);
    if (bot === undefined) throw new UnknownBot(botId);
    const chat = await this.#openChat(bot, channel);
    return { chatId: chat.chatId };
  }

  async #openChat(bot: BotDef, channel: ChatChannel, causationId?: string): Promise<ChatState> {
    const chatId = uuidv7();
    await this.#log.append(ChatOpened.create({ chatId, bot: bot.id, channel }), {
      origin: botOrigin(bot.id),
      correlationId: chatId,
      causationId,
    });
    await this.#folded(() => this.#board.get(chatId) !== undefined);
    return this.#board.get(chatId)!;
  }

  async receiveForBot(
    botId: string,
    content: string,
    causationId?: string,
  ): Promise<{ chatId: string; messageId: string }> {
    const bot = this.#bot(botId);
    if (bot === undefined) throw new UnknownBot(botId);
    const chat =
      this.#board.forBot(botId).findLast((chat) => chat.channel.kind === "api") ??
      (await this.#openChat(bot, { kind: "api" }, causationId));
    const { messageId } = await this.receive(chat.chatId, content, undefined, causationId);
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

  history(chatId: string, options: ChatHistoryOptions = {}): ChatHistoryPage {
    return readChatHistory(this.#chat(chatId).messages, options);
  }

  // A message to the bot. `causationId` is the envelope the message came from,
  // a connection's receipt; an API message has none.
  async receive(
    chatId: string,
    content: string,
    author?: { id: string; name?: string },
    causationId?: string,
  ): Promise<{ messageId: string }> {
    // A message appended before the listener exists would be in the log with
    // nobody to run it.
    if (this.#controller === undefined) throw new ChatNotReady();
    const chat = this.#chat(chatId);
    const messageId = uuidv7();
    await this.#log.append(
      ChatMessageReceived.create({
        chatId,
        messageId,
        content,
        ...(author === undefined ? {} : { author }),
      }),
      { origin: botOrigin(chat.bot), correlationId: chatId, causationId },
    );
    await this.#folded(() => this.#board.eventIdOf(messageId) !== undefined);
    return { messageId };
  }

  /**
   * The bot's message, from the session `taskId`, appended under that session's
   * lineage. With `done`, the chat's running session is ended once the message
   * is in the log, and its run succeeds; the next message starts a new session.
   * HTTP adapters use `deferDone` to terminate only after sending the response.
   */
  async say(
    chatId: string,
    taskId: string,
    content: string | undefined,
    options: { done?: boolean; deferDone?: (finish: () => void) => void } = {},
  ): Promise<{ messageId?: string; done?: boolean }> {
    const chat = this.#chat(chatId);
    const session = this.#sessionOf(chat, taskId);
    const taskToEnd =
      options.done && options.deferDone ? this.#sessions.status(chatId).running : undefined;
    let messageId: string | undefined;
    if (content !== undefined) {
      messageId = uuidv7();
      await this.#log.append(ChatMessageSent.create({ chatId, messageId, content }), {
        origin: botOrigin(chat.bot),
        taskId,
        correlationId: chatId,
        causationId:
          session.lastMessageId === undefined
            ? undefined
            : this.#board.eventIdOf(session.lastMessageId),
      });
      const id = messageId;
      await this.#folded(() => this.#board.eventIdOf(id) !== undefined);
    }
    if (options.done !== true) return messageId === undefined ? {} : { messageId };
    if (options.deferDone) {
      if (taskToEnd !== undefined) {
        options.deferDone(() => {
          if (this.#sessions.status(chatId).running === taskToEnd) this.#sessions.done(chatId);
        });
      }
      return { ...(messageId === undefined ? {} : { messageId }), done: taskToEnd !== undefined };
    }
    return { ...(messageId === undefined ? {} : { messageId }), done: this.#sessions.done(chatId) };
  }

  /**
   * The next message after `after` from the requested side, the chat's status
   * once it differs from `status`, or `pending` when the wait elapses. Naming the
   * running session as `taskId` hands it the next queued user message instead.
   */
  async wait(chatId: string, options: ChatWaitOptions = {}): Promise<ChatWaitResult> {
    const chat = this.#chat(chatId);
    const { signal, timeoutMs } = options;

    if (options.taskId !== undefined) {
      const running = this.#sessions.status(chatId).running;
      if (running !== options.taskId) throw new NotAChatSession(chatId, options.taskId);
      const message = await this.#sessions.nextMessage(chatId, options.taskId, {
        signal,
        timeoutMs,
      });
      return message === undefined ? { pending: true } : { message };
    }

    const check = (): ChatWaitResult | undefined => {
      const [message] = this.#board.messagesAfter(chat.chatId, options.after, options.from);
      if (message !== undefined) return { message };
      if (options.status !== undefined) {
        const { running } = this.#sessions.status(chatId);
        const status: ChatStatus = running === undefined ? "idle" : "running";
        if (status !== options.status) return { status, running };
      }
      return undefined;
    };

    const now = check();
    if (now !== undefined) return now;
    if (signal?.aborted) return { pending: true };

    return new Promise<ChatWaitResult>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const settle = (result: ChatWaitResult) => {
        unsubscribeBoard();
        unsubscribeSessions();
        if (timer !== undefined) clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        resolve(result);
      };
      const recheck = () => {
        const result = check();
        if (result !== undefined) settle(result);
      };
      const onAbort = () => settle({ pending: true });
      const unsubscribeBoard = this.#board.onEvent(recheck);
      const unsubscribeSessions = this.#sessions.onChange(recheck);
      signal?.addEventListener("abort", onAbort, { once: true });
      if (timeoutMs !== undefined) timer = setTimeout(() => settle({ pending: true }), timeoutMs);
    });
  }

  // Kills the running session. The queue stays; its next message starts another.
  stopChat(chatId: string): { stopped: boolean } {
    this.#chat(chatId);
    return { stopped: this.#sessions.stopSession(chatId) };
  }

  // Discovery lists only the tools the chat's bot may call. runTool also checks
  // the session and tool on every invocation.
  toolsForChat(chatId: string): readonly BotTool[] {
    const chat = this.#chat(chatId);
    const bot = this.#bot(chat.bot);
    if (bot === undefined) throw new UnknownBot(chat.bot);
    return bot.mcpTools;
  }

  /**
   * Sends a tool's command on the session's behalf and resolves with the
   * command outcome or the workflow instance it spawned. Refuses tools the bot
   * does not list and input the command's schema rejects, with the issues.
   */
  async runTool(
    chatId: string,
    taskId: string,
    toolName: string,
    input: unknown,
    signal: AbortSignal,
  ): Promise<BotToolResult> {
    const chat = this.#chat(chatId);
    const bot = this.#bot(chat.bot);
    if (bot === undefined) throw new UnknownBot(chat.bot);
    const tool = bot.mcpTools.find((candidate) => candidate.name === toolName);
    if (tool === undefined) throw new UnknownTool(bot.name, toolName);
    const parsed = parseToolInput(tool, input);
    if (!parsed.success) throw new ToolInputError(toolName, parsed.issues);
    const session = this.#sessionOf(chat, taskId);
    if (this.#workflows === undefined) {
      throw new Error("This server has no command router for bot tools.");
    }

    const [command] = await this.#log.append(
      {
        kind: "command",
        type: (isCommandDef(tool) ? tool : tool.trigger).name,
        payload: input,
      },
      {
        origin: botOrigin(bot.id),
        taskId,
        correlationId: chatId,
        causationId:
          session.lastMessageId === undefined
            ? undefined
            : this.#board.eventIdOf(session.lastMessageId),
      },
    );
    if (isCommandDef(tool)) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 25_000);
      try {
        const { command: _, ...outcome } = await this.#workflows.awaitCommand(
          command!,
          AbortSignal.any([signal, controller.signal]),
        );
        return { commandId: command!.id, ...outcome };
      } finally {
        clearTimeout(timer);
      }
    }
    const instance = await this.#workflows.instanceFor(command!.id, signal);
    if (instance === undefined) {
      throw new Error(`Workflow "${tool.name}" did not start for command ${command!.id}.`);
    }
    return { commandId: command!.id, workflowId: instance.workflowId };
  }

  #chat(chatId: string): ChatState {
    const chat = this.#board.get(chatId);
    if (chat === undefined) throw new UnknownChat(chatId);
    return chat;
  }

  // The running session first; a finished one is still a session of this chat,
  // so a message racing its exit, or a resumed conversation still naming its
  // first run, is taken rather than refused and caused by the latest user message.
  #sessionOf(chat: ChatState, taskId: string): { lastMessageId?: string } {
    const running = this.#sessions.session(taskId);
    if (running !== undefined && running.chatId === chat.chatId) return running;
    const task = this.#taskBoard.get(taskId);
    if (task?.taskType === BOT_SESSION_TASK_TYPE && task.input["chatId"] === chat.chatId) {
      const lastUser = chat.messages.findLast((message) => message.from === "user");
      return lastUser === undefined ? {} : { lastMessageId: lastUser.messageId };
    }
    throw new NotAChatSession(chat.chatId, taskId);
  }

  #summary(chat: ChatState): ChatSummary {
    const {
      running,
      queued,
      queuedMessageIds = [],
      waitingForMessage = false,
    } = this.#sessions.status(chat.chatId);
    return {
      chatId: chat.chatId,
      bot: chat.bot,
      channel: chat.channel,
      openedAt: chat.openedAt.toISOString(),
      status: running === undefined ? "idle" : "running",
      ...(running === undefined ? {} : { running }),
      waitingForMessage,
      queued,
      queuedMessageIds,
      messages: chat.messages.length,
      ...(chat.messages.length === 0
        ? {}
        : { lastMessageId: chat.messages[chat.messages.length - 1]!.messageId }),
    };
  }

  // A bot's message on a connection-backed chat goes back out through the
  // connection. The message is in the log already, so a failed send is warned
  // about, never retried into a duplicate.
  async #deliver(chatId: string, content: string): Promise<void> {
    const chat = this.#board.get(chatId);
    if (chat === undefined || chat.channel.kind !== "discord") return;
    const connector = this.#connectors.get(chat.channel.connectionId);
    if (connector?.send === undefined) {
      this.#warn(
        `Chat "${chatId}": connector "${chat.channel.connectionId}" cannot send; message not delivered.`,
      );
      return;
    }
    const send = connector.send.bind(connector);
    try {
      for (const piece of splitMessage(content, this.#deliveryLimit)) {
        await send({ channelId: chat.channel.channelId, content: piece });
      }
    } catch (err) {
      this.#warn(`Chat "${chatId}": delivery through "${connector.id}" failed: ${reason(err)}`);
    }
  }

  // Resolves once the board reflects an append this service just made, so the
  // caller's next read sees it. Bounded: a tail that has stalled is warned
  // about rather than waited on forever.
  #folded(predicate: () => boolean): Promise<void> {
    if (predicate()) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        unsubscribe();
        this.#warn("ChatBoard did not fold an append in time.");
        resolve();
      }, this.#foldTimeoutMs);
      const unsubscribe = this.#board.onEvent(() => {
        if (!predicate()) return;
        clearTimeout(timer);
        unsubscribe();
        resolve();
      });
    });
  }
}

/**
 * Pieces of at most `limit` characters, breaking at a newline where one falls
 * in the window and at a space otherwise; a single word longer than the limit is
 * cut. An empty message is one empty piece, which a sender may then refuse.
 */
export function splitMessage(content: string, limit: number): string[] {
  if (content.length <= limit) return [content];
  const pieces: string[] = [];
  let rest = content;
  while (rest.length > limit) {
    const window = rest.slice(0, limit + 1);
    let cut = window.lastIndexOf("\n");
    if (cut <= 0) cut = window.lastIndexOf(" ");
    if (cut <= 0) cut = limit;
    pieces.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^[\n ]/, "");
  }
  if (rest.length > 0) pieces.push(rest);
  return pieces;
}
