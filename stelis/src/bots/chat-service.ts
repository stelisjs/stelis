import type { IncomingMessage } from "node:http";
import { uuidv7 } from "uuidv7";
import type { AttachmentStore } from "./attachment-store.js";
import type { Attachment } from "./attachment.js";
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
import { ChatMessageReceived, ChatMessageSent, ChatOpened } from "../stelisEvents.js";
import { BOT_SESSION_TASK_TYPE } from "../stelisTasks.js";
import {
  botOrigin,
  parseToolInput,
  toolCommand,
  type BotDef,
  type BotTool,
  type ChatMessage,
} from "./bot.js";
import type { ChatBoard, ChatState } from "./chat-board.js";
import { readChatHistory, type ChatHistoryOptions, type ChatHistoryPage } from "./chat-history.js";
import type { NextMessageOptions, RunningSession } from "./bot-session-host.js";
import {
  DynamicBotError,
  type DynamicBotRegistry,
  type DynamicBotInstance,
} from "./dynamic-bot-registry.js";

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
  attachments: AttachmentStore;
  log: EventLog;
  board: ChatBoard;
  bots: readonly BotDef[];
  botRegistry?: DynamicBotRegistry;
  sessions: ChatSessions;
  taskBoard: { get(taskId: string): TaskState | undefined };
  workflows?: ChatWorkflows;
  warn?(message: string): void;
  // How long an append gets to fold into the board before the call reports
  // it anyway.
  foldTimeoutMs?: number;
}

export type BotToolResult =
  | { commandId: string; workflowId: string }
  | ({ commandId: string } & Omit<CommandOutcome, "command">);

export type ChatStatus = "idle" | "running";

export interface ChatSummary {
  chatId: string;
  bot: string;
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
const SESSION_FINISHED = "Session finished";
export class ChatService {
  readonly attachments: AttachmentStore;
  readonly #botRegistry: DynamicBotRegistry | undefined;
  readonly #log: EventLog;
  readonly #board: ChatBoard;
  readonly #bots = new Map<string, BotDef>();
  readonly #sessions: ChatSessions;
  readonly #taskBoard: ChatServiceOptions["taskBoard"];
  readonly #workflows: ChatWorkflows | undefined;
  readonly #warn: (message: string) => void;
  readonly #foldTimeoutMs: number;
  #unsubscribe: (() => void) | undefined;

  constructor(options: ChatServiceOptions) {
    this.attachments = options.attachments;
    this.#botRegistry = options.botRegistry;
    this.#log = options.log;
    this.#board = options.board;
    this.#sessions = options.sessions;
    this.#taskBoard = options.taskBoard;
    this.#workflows = options.workflows;
    this.#warn = options.warn ?? (() => {});
    this.#foldTimeoutMs = options.foldTimeoutMs ?? DEFAULT_FOLD_TIMEOUT_MS;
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

  start(): void {
    if (this.#unsubscribe) throw new Error("ChatService is already started.");

    this.#unsubscribe = this.#board.onEvent((event) => {
      if (ChatMessageReceived.is(event)) {
        const messages = this.#board.get(event.payload.chatId)?.messages ?? [];
        const message = messages[messages.length - 1];
        if (message?.messageId === event.payload.messageId) this.#sessions.received(message);
      }
    });
  }

  stop(): void {
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;
  }

  // Mints the chat id and records the open; resolves once the board shows it.
  async open(botId: string): Promise<{ chatId: string }> {
    const bot = this.#bot(botId);
    if (bot === undefined) throw new UnknownBot(botId);
    const chat = await this.#openChat(bot);
    return { chatId: chat.chatId };
  }

  async #openChat(bot: BotDef, causationId?: string): Promise<ChatState> {
    const chatId = uuidv7();
    await this.#log.append(ChatOpened.create({ chatId, bot: bot.id }), {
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
    attachments?: Attachment[],
  ): Promise<{ chatId: string; messageId: string }> {
    const bot = this.#bot(botId);
    if (bot === undefined) throw new UnknownBot(botId);
    const chat = this.#board.forBot(botId).at(-1) ?? (await this.#openChat(bot, causationId));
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

  history(chatId: string, options: ChatHistoryOptions = {}): ChatHistoryPage {
    return readChatHistory(this.#chat(chatId).messages, options);
  }

  async receiveUpload(chatId: string, request: IncomingMessage): Promise<{ messageId: string }> {
    this.get(chatId);
    const { content, attachments } = await this.attachments.receive(request);
    try {
      return await this.receive(chatId, content, undefined, attachments);
    } catch (error) {
      await this.attachments.remove(attachments);
      throw error;
    }
  }

  // `causationId` links a message to the event or command that prompted it.
  async receive(
    chatId: string,
    content: string,
    causationId?: string,
    attachments?: Attachment[],
  ): Promise<{ messageId: string }> {
    // A message appended before the listener exists would be in the log with
    // nobody to run it.
    if (this.#unsubscribe === undefined) throw new ChatNotReady();
    const chat = this.#chat(chatId);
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

  /**
   * The bot's message, from the session `taskId`, appended under that session's
   * lineage. With `done`, the chat's running session is ended once the message
   * is in the log, and its run succeeds; the next message starts a new session.
   * Finishing without text, from a session that never replied, sends "Session
   * finished" instead, so the chat and its integrations see the session end.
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
    const ending = options.done === true && !content?.trim();
    const replied = chat.messages.some((m) => m.from === "bot" && m.taskId === taskId);
    const notice = ending && !replied;
    const text = ending ? (notice ? SESSION_FINISHED : undefined) : content;
    let messageId: string | undefined;
    if (text !== undefined) {
      messageId = uuidv7();
      await this.#log.append(
        ChatMessageSent.create({
          chatId,
          bot: chat.bot,
          messageId,
          content: text,
          ...(notice ? { notice: "session-finished" as const } : {}),
        }),
        {
          origin: botOrigin(chat.bot),
          taskId,
          correlationId: chatId,
          causationId:
            session.lastMessageId === undefined
              ? undefined
              : this.#board.eventIdOf(session.lastMessageId),
        },
      );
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
        type: toolCommand(tool).name,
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
