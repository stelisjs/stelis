// Where a bot session lives: one PTY per session, one session at a time per chat,
// streamed to the dashboard the way a workflow step is.
//
// Host-driven like a step: a received message dispatches and claims a
// `stelis.bot.session` run, then spawns the bot's command. One session runs per
// chat. A message arriving while one runs goes to it if it is waiting for one and
// queues otherwise; when the session ends, by its own `done`, a stop, or exiting,
// the next session starts with every queued message. A session that said `done`
// succeeds whatever its exit code; otherwise the exit code is the outcome.

import { resolve } from "node:path";
import { uuidv7 } from "uuidv7";
import type { AttachmentStore } from "./attachment-store.js";
import { isTerminal, type TaskState } from "../tasks/task-fold.js";
import type { DispatchMetadata } from "../tasks/task.js";
import { BOT_SESSION_TASK_TYPE } from "../stelisTasks.js";
import { loadNodePty, PtyError, PtyTerminal } from "../runs/pty-terminal.js";
import { spawnEnv } from "../runs/spawn-env.js";
import type { ReopenRefusal, SessionHealth } from "../runs/terminal.js";
import {
  botOrigin,
  botMessages,
  renderBotPrompt,
  resolveBotState,
  recentBotMessages,
  type BotDef,
  type BotSessionContext,
  type ChatMessage,
} from "./bot.js";
import { reason } from "../client/http.js";

// The lifecycle facts a session leaves behind. The host does not append them
// itself: what they mean on the log belongs to whoever composed it.
export interface BotSessionLog {
  dispatched(
    session: {
      taskId: string;
      input: {
        bot: string;
        chatId: string;
        command: string;
        cwd?: string;
        reopen?: true;
        reopenTerminal?: string;
        botSessionGeneration?: number;
      };
    },
    lineage: DispatchMetadata,
  ): Promise<void>;
  claimed(taskId: string, lineage: DispatchMetadata): Promise<void>;
  succeeded(taskId: string, data: Record<string, unknown>): Promise<void>;
  failed(taskId: string, data: Record<string, unknown>): Promise<void>;
}

// What the host reads of the chats: the chat a message belongs to, its history,
// and the envelope id a message was appended under.
export interface BotSessionChats {
  get(chatId: string): { bot: string; messages: readonly ChatMessage[] } | undefined;
  eventIdOf(messageId: string): string | undefined;
}

export interface BotSessionBoard {
  get(taskId: string): TaskState | undefined;
  all(): TaskState[];
}

export interface BotSessionHostOptions {
  attachments: AttachmentStore;
  projectRoot: string;
  bots: readonly BotDef[];
  botRegistry?: {
    get(name: string): BotDef | undefined;
    sessionGeneration?(name: string): number | undefined;
  };
  chats: BotSessionChats;
  taskBoard: BotSessionBoard;
  sessionLog: BotSessionLog;
  // Called from the PTY's data handler, so it must be sync and must not throw.
  recordOutput?(taskId: string, chunk: string): void;
  warn?(message: string): void;
  // How long a session gets to exit after SIGTERM before SIGKILL.
  killTimeoutMs?: number;
  maxFinishedRuns?: number;
}

const DEFAULT_KILL_TIMEOUT_MS = 3_000;
const DEFAULT_MAX_FINISHED = 20;

export class BotSessionError extends PtyError {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "BotSessionError";
  }
}

export interface RunningSession {
  taskId: string;
  chatId: string;
  bot: string;
  // The message the session most recently took: what its next append answers.
  lastMessageId: string;
}

export interface NextMessageOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

interface Session {
  taskId: string;
  chatId: string;
  bot: BotDef;
  botSessionGeneration?: number;
  terminal: PtyTerminal;
  health: SessionHealth;
  cwd: string;
  lastMessageId: string;
  reopenTerminal?: string;
  // A human's terminal on the finished session, not the chat's session.
  reopened?: true;
  waiter?: (message: ChatMessage | undefined) => void;
  // Why the host ended the process, once it has; how the run is then recorded.
  end?: "done" | "stopped";
  killTimer?: ReturnType<typeof setTimeout>;
  finishedAt?: number;
}

interface ChatRuntime {
  chatId: string;
  running?: Session;
  // Received while a session was running, in log order; the next session
  // starts with all of them.
  queue: ChatMessage[];
  // Successful run ids since the latest new conversation, oldest first.
  // Seeded from the board on first use, then extended as sessions are recorded.
  sessions?: string[];
  botSessionGeneration?: number;
}

/**
 * Spawns and supervises bot sessions. Nothing here throws at its caller after
 * `start`: a session that cannot be spawned fails its run and the chat moves on
 * to the next message.
 */
export class BotSessionHost {
  readonly #options: BotSessionHostOptions;
  readonly #attachments: AttachmentStore;
  readonly #warn: (message: string) => void;
  readonly #bots = new Map<string, BotDef>();
  readonly #chats = new Map<string, ChatRuntime>();
  readonly #runs = new Map<string, Session>();
  readonly #inFlight = new Set<Promise<unknown>>();
  readonly #listeners = new Set<() => void>();
  #pty: typeof import("node-pty") | undefined;
  #stelisUrl = "";
  #started = false;
  #stopping = false;

  constructor(options: BotSessionHostOptions) {
    this.#options = options;
    this.#attachments = options.attachments;
    this.#warn = options.warn ?? (() => {});
    for (const bot of options.bots) {
      this.#bots.set(bot.id, bot);
    }
  }

  // `stelisUrl` is injected as STELIS_URL, so a session's CLI or MCP client finds
  // this server.
  async start(stelisUrl: string): Promise<void> {
    if (this.#started) throw new Error("BotSessionHost is already started.");
    this.#started = true;
    this.#stelisUrl = stelisUrl;
    try {
      this.#pty = await loadNodePty("bots");
    } catch (err) {
      throw new BotSessionError(reason(err), { cause: err });
    }
    await this.sweep();
  }

  async stop(): Promise<void> {
    this.#stopping = true;
    for (const run of this.#runs.values()) {
      run.waiter?.(undefined);
      run.terminal.kill("SIGTERM");
    }
    const hardKill = setTimeout(() => {
      for (const run of this.#runs.values()) run.terminal.kill("SIGKILL");
    }, this.#options.killTimeoutMs ?? DEFAULT_KILL_TIMEOUT_MS);
    while (this.#inFlight.size > 0) {
      await Promise.all([...this.#inFlight].map((p) => p.catch(() => {})));
    }
    clearTimeout(hardKill);
  }

  /**
   * A session still open on the board was left by whatever killed the last
   * process. Failed rather than released: nothing ever claims a session but the
   * host that dispatched it, and its message is not re-run.
   */
  async sweep(): Promise<void> {
    for (const task of this.#options.taskBoard.all()) {
      if (task.taskType !== BOT_SESSION_TASK_TYPE || isTerminal(task.status)) continue;
      if (task.status === "running" && !task.claimedBy?.startsWith(botOrigin(""))) continue;
      try {
        await this.#options.sessionLog.failed(task.taskId, {
          reason: "The session did not survive the last `stelis start`.",
        });
      } catch (err) {
        this.#warn(`Bot session "${task.taskId}" could not be failed at boot: ${reason(err)}`);
      }
    }
  }

  // Session starts and ends, for a wait that watches a chat's status.
  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #notify(): void {
    for (const listener of this.#listeners) {
      try {
        listener();
      } catch (err) {
        this.#warn(`BotSessionHost listener threw: ${reason(err)}`);
      }
    }
  }

  /**
   * A message the chat board has folded. A waiting session takes it, any other
   * running session leaves it queued for the next, and an idle chat starts a
   * session with it at once.
   */
  received(message: ChatMessage): void {
    const chat = this.#chat(message.chatId);
    const running = chat.running;
    if (running === undefined) {
      this.#start(chat, [message]);
      return;
    }
    if (running.waiter !== undefined) {
      const waiter = running.waiter;
      running.waiter = undefined;
      running.lastMessageId = message.messageId;
      waiter(message);
      return;
    }
    chat.queue.push(message);
    this.#notify();
  }

  /**
   * The next user message for the running session `taskId`: the oldest queued
   * one at once, otherwise the next to arrive. Resolves undefined when the wait
   * elapses, the signal fires, or the session ends.
   */
  nextMessage(
    chatId: string,
    taskId: string,
    options: NextMessageOptions = {},
  ): Promise<ChatMessage | undefined> {
    const chat = this.#chats.get(chatId);
    const session = chat?.running;
    if (chat === undefined || session === undefined || session.taskId !== taskId) {
      return Promise.resolve(undefined);
    }
    const queued = chat.queue.shift();
    if (queued !== undefined) {
      session.lastMessageId = queued.messageId;
      return Promise.resolve(queued);
    }
    if (options.signal?.aborted) return Promise.resolve(undefined);

    return new Promise((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const settle = (message: ChatMessage | undefined) => {
        if (session.waiter === settle) session.waiter = undefined;
        if (timer !== undefined) clearTimeout(timer);
        options.signal?.removeEventListener("abort", onAbort);
        resolve(message);
      };
      const onAbort = () => settle(undefined);
      // One waiter per session: a second wait supersedes the first.
      session.waiter?.(undefined);
      session.waiter = settle;
      options.signal?.addEventListener("abort", onAbort, { once: true });
      if (options.timeoutMs !== undefined) {
        timer = setTimeout(() => settle(undefined), options.timeoutMs);
      }
    });
  }

  // Kills the chat's running session and fails its run; queued messages start
  // the next. Returns whether there was one to kill.
  stopSession(chatId: string): boolean {
    const session = this.#chats.get(chatId)?.running;
    if (session === undefined) return false;
    session.end = "stopped";
    this.#end(session);
    return true;
  }

  // The chat's running session has said it is done: its process is ended and
  // its run succeeds whatever exit code that produces. Returns whether one ran.
  done(chatId: string): boolean {
    const session = this.#chats.get(chatId)?.running;
    if (session === undefined) return false;
    session.end ??= "done";
    this.#end(session);
    return true;
  }

  #end(session: Session): void {
    session.waiter?.(undefined);
    session.terminal.kill("SIGTERM");
    session.killTimer ??= setTimeout(
      () => session.terminal.kill("SIGKILL"),
      this.#options.killTimeoutMs ?? DEFAULT_KILL_TIMEOUT_MS,
    );
  }

  status(chatId: string): {
    running?: string;
    queued: number;
    queuedMessageIds: string[];
    waitingForMessage: boolean;
  } {
    const chat = this.#chats.get(chatId);
    return {
      running: chat?.running?.taskId,
      queued: chat?.queue.length ?? 0,
      queuedMessageIds: chat?.queue.map((message) => message.messageId) ?? [],
      waitingForMessage: chat?.running?.waiter !== undefined,
    };
  }

  // The running session with this task id, if any.
  session(taskId: string): RunningSession | undefined {
    const run = this.#runs.get(taskId);
    if (run === undefined || run.health.status !== "running" || run.reopened) return undefined;
    return {
      taskId,
      chatId: run.chatId,
      bot: run.bot.id,
      lastMessageId: run.lastMessageId,
    };
  }

  has(taskId: string): boolean {
    return this.#runs.has(taskId);
  }

  snapshot(): SessionHealth[] {
    return [...this.#runs.values()].map(({ health, terminal, reopenTerminal }) => ({
      ...health,
      ...(reopenTerminal === undefined ? {} : { reopenable: true }),
      uptimeMs: terminal.startedAt === undefined ? undefined : Date.now() - terminal.startedAt,
    }));
  }

  scrollback(taskId: string): readonly string[] {
    return this.#existing(taskId).terminal.scrollback();
  }

  /**
   * Spawns the finished session's `reopenTerminal` command in its kept terminal.
   * Returns why nothing was spawned, or undefined once it was. The process works
   * nothing and reports nothing: it closes when the human closes it.
   */
  reopen(taskId: string): ReopenRefusal | undefined {
    const task = this.#options.taskBoard.get(taskId);
    if (task === undefined || task.taskType !== BOT_SESSION_TASK_TYPE) return "unknown-task";
    let run = this.#runs.get(taskId);
    const recorded = task.input["reopenTerminal"];
    const command = run?.reopenTerminal ?? (typeof recorded === "string" ? recorded : undefined);
    if (command === undefined) return "not-declared";
    if (!isTerminal(task.status)) return "not-finished";
    if (run?.health.status === "running") return "already-open";
    if (!this.#started || this.#stopping || this.#pty === undefined) return "unavailable";

    if (run === undefined) {
      const botId = String(task.input["bot"]);
      const bot = this.#options.botRegistry?.get(botId) ?? this.#bots.get(botId);
      if (bot === undefined) return "unavailable";
      const recordedCwd = task.input["cwd"];
      run = {
        taskId,
        chatId: String(task.input["chatId"]),
        bot,
        terminal: new PtyTerminal({ label: taskId, warn: this.#warn }),
        health: { taskId, taskType: BOT_SESSION_TASK_TYPE, status: "exited" },
        cwd:
          typeof recordedCwd === "string"
            ? resolve(this.#options.projectRoot, recordedCwd)
            : this.#options.projectRoot,
        lastMessageId: "",
        reopenTerminal: command,
      };
      const { recordOutput } = this.#options;
      if (recordOutput !== undefined) {
        run.terminal.subscribe((chunk) => recordOutput(taskId, chunk));
      }
      this.#runs.set(taskId, run);
    }

    const session = run;
    session.reopened = true;
    session.health = { taskId, taskType: BOT_SESSION_TASK_TYPE, status: "running" };
    session.finishedAt = undefined;
    this.#notify();

    let exited: Promise<number>;
    try {
      exited = session.terminal.spawn(this.#pty, {
        command,
        cwd: session.cwd,
        // Blanked rather than left out: the inherited environment may hold another run's.
        env: spawnEnv({
          STELIS_URL: this.#stelisUrl,
          STELIS_TASK_ID: "",
          STELIS_CHAT_ID: "",
          STELIS_CORRELATION_ID: "",
        }),
      });
    } catch (err) {
      this.#warn(`Reopen for bot session "${taskId}" could not start: ${reason(err)}`);
      this.#options.recordOutput?.(taskId, note(`reopen could not start: ${reason(err)}`));
      this.#finish(session, 1);
      this.#prune();
      this.#notify();
      return undefined;
    }

    const settle = exited
      .then((exitCode) => {
        this.#finish(session, exitCode);
        this.#prune();
        this.#notify();
      })
      .finally(() => this.#inFlight.delete(settle));
    this.#inFlight.add(settle);
    return undefined;
  }

  subscribe(taskId: string, listener: (chunk: string) => void): () => void {
    return this.#existing(taskId).terminal.subscribe(listener);
  }

  input(taskId: string, data: string): void {
    this.#existing(taskId).terminal.input(data);
  }

  resize(taskId: string, cols: number, rows: number): void {
    this.#existing(taskId).terminal.resize(cols, rows);
  }

  #existing(taskId: string): Session {
    const run = this.#runs.get(taskId);
    if (!run) throw new Error(`No bot session "${taskId}".`);
    return run;
  }

  #chat(chatId: string): ChatRuntime {
    let chat = this.#chats.get(chatId);
    if (chat === undefined) {
      chat = { chatId, queue: [] };
      this.#chats.set(chatId, chat);
    }
    return chat;
  }

  #sessionsOf(chat: ChatRuntime, generation: number | undefined): string[] {
    if (chat.sessions !== undefined && chat.botSessionGeneration !== generation) {
      chat.sessions = [];
    }
    if (chat.sessions === undefined) {
      chat.sessions = [];
      for (const task of this.#options.taskBoard.all()) {
        if (task.taskType !== BOT_SESSION_TASK_TYPE || task.input["chatId"] !== chat.chatId) {
          continue;
        }
        if (task.input["reopen"] !== true) chat.sessions = [];
        if (task.status === "succeeded" && task.input["botSessionGeneration"] === generation)
          chat.sessions.push(task.taskId);
      }
    }
    chat.botSessionGeneration = generation;
    return chat.sessions;
  }

  // Marks the chat busy synchronously, so a message arriving during preparation
  // queues rather than starting a second session.
  #start(chat: ChatRuntime, messages: ChatMessage[]): void {
    const message = messages[messages.length - 1]!;
    if (!this.#started || this.#stopping || this.#pty === undefined) {
      this.#warn(
        `Chat "${chat.chatId}": message ${message.messageId} arrived with no host to run it.`,
      );
      return;
    }
    const state = this.#options.chats.get(chat.chatId);
    const bot =
      state === undefined
        ? undefined
        : (this.#options.botRegistry?.get(state.bot) ?? this.#bots.get(state.bot));
    if (state === undefined || bot === undefined) {
      this.#warn(
        `Chat "${chat.chatId}": no bot "${state?.bot ?? "?"}" is configured to answer message ${message.messageId}.`,
      );
      return;
    }

    const taskId = uuidv7();
    const session: Session = {
      taskId,
      chatId: chat.chatId,
      bot,
      botSessionGeneration: this.#options.botRegistry?.sessionGeneration?.(bot.id),
      terminal: new PtyTerminal({ label: taskId, warn: this.#warn }),
      health: { taskId, taskType: BOT_SESSION_TASK_TYPE, status: "running" },
      cwd:
        bot.cwd === undefined
          ? this.#options.projectRoot
          : resolve(this.#options.projectRoot, bot.cwd),
      lastMessageId: message.messageId,
    };
    chat.running = session;
    this.#runs.set(taskId, session);
    this.#notify();

    const execution = this.#execute(chat, session, messages)
      .catch((err: unknown) => {
        this.#warn(`Bot session "${taskId}" for chat "${chat.chatId}" failed: ${reason(err)}`);
      })
      .finally(() => {
        if (chat.running === session) chat.running = undefined;
        session.waiter?.(undefined);
        if (session.killTimer !== undefined) clearTimeout(session.killTimer);
        this.#inFlight.delete(execution);
        this.#prune();
        this.#notify();
        this.#next(chat);
      });
    this.#inFlight.add(execution);
  }

  #next(chat: ChatRuntime): void {
    if (this.#stopping || chat.running !== undefined || chat.queue.length === 0) return;
    this.#start(chat, chat.queue.splice(0));
  }

  async #execute(chat: ChatRuntime, session: Session, messages: ChatMessage[]): Promise<void> {
    const forBot = (message: ChatMessage) => this.#attachments.forBot(message);
    const message = forBot(messages[messages.length - 1]!);
    const { bot, taskId, chatId } = session;
    const sessions = this.#sessionsOf(chat, session.botSessionGeneration);
    const now = Date.now();
    const history = [...(this.#options.chats.get(chatId)?.messages ?? [])];
    // Measure arrival times, so queued messages and slow preparation do not age
    // a message out of the reopen window. The first pending message starts it.
    const first = history.findIndex((entry) => entry.messageId === messages[0]!.messageId);
    const previous = first > 0 ? history[first - 1] : undefined;
    const gap = Date.parse(messages[0]!.at) - Date.parse(previous?.at ?? "");
    const reopen =
      bot.reopenSession !== undefined &&
      sessions.length > 0 &&
      gap >= 0 &&
      gap < bot.reopenSession.withinMs;
    const shape = reopen ? bot.reopenSession!.command : bot.newSession;
    if (!reopen) chat.sessions = [];
    const context: BotSessionContext = {
      chatId,
      taskId,
      botName: bot.name,
      stelisUrl: this.#stelisUrl,
      message,
      sessions: reopen ? [...sessions] : [],
      history: async () => (this.#options.chats.get(chatId)?.messages ?? []).map(forBot),
      getPendingMessages: () => botMessages(messages.map(forBot)),
      getMessages: ({ withinMs }) =>
        botMessages(recentBotMessages(history, messages, withinMs, now).map(forBot)),
    };
    let command = "";
    let preparationFailure: string | undefined;
    try {
      const state = await resolveBotState(bot, context);
      if (session.end !== undefined || this.#stopping) {
        this.#runs.delete(taskId);
        return;
      }
      const botSession = {
        ...context,
        prompt: renderBotPrompt(bot, chatId, taskId, state, reopen),
      };
      command = typeof shape === "function" ? shape(botSession, state) : shape;
      if (typeof command !== "string") {
        command = "";
        throw new TypeError(`Bot "${bot.name}" CLI must return a shell string.`);
      }
      const reopenTerminal =
        typeof bot.reopenTerminal === "function"
          ? bot.reopenTerminal(botSession, state)
          : bot.reopenTerminal;
      if (reopenTerminal !== undefined && typeof reopenTerminal !== "string") {
        throw new TypeError(`Bot "${bot.name}" reopenTerminal must return a shell string.`);
      }
      session.reopenTerminal = reopenTerminal;
    } catch (err) {
      preparationFailure = `The session could not be prepared: ${reason(err)}`;
    }
    if (session.end !== undefined || this.#stopping) {
      this.#runs.delete(taskId);
      return;
    }

    const lineage: DispatchMetadata = {
      origin: botOrigin(bot.id),
      correlationId: chatId,
      causationId: this.#options.chats.eventIdOf(message.messageId),
    };
    await this.#options.sessionLog.dispatched(
      {
        taskId,
        input: {
          bot: bot.id,
          chatId,
          command,
          ...(bot.cwd === undefined ? {} : { cwd: bot.cwd }),
          ...(reopen ? { reopen: true as const } : {}),
          ...(session.reopenTerminal === undefined
            ? {}
            : { reopenTerminal: session.reopenTerminal }),
          ...(session.botSessionGeneration === undefined
            ? {}
            : { botSessionGeneration: session.botSessionGeneration }),
        },
      },
      lineage,
    );

    const { recordOutput } = this.#options;
    if (recordOutput !== undefined) {
      session.terminal.subscribe((chunk) => recordOutput(taskId, chunk));
    }

    if (preparationFailure !== undefined) {
      this.#finish(session, 1);
      await this.#report(session, 1, preparationFailure);
      return;
    }

    try {
      await this.#options.sessionLog.claimed(taskId, lineage);
    } catch (err) {
      this.#finish(session, 1);
      throw new Error(`Bot session "${taskId}" could not be claimed: ${reason(err)}`);
    }

    if (session.end !== undefined) {
      this.#finish(session, 1);
      await this.#report(session, 1);
      return;
    }

    let exited: Promise<number>;
    try {
      exited = session.terminal.spawn(this.#pty!, {
        command,
        cwd: session.cwd,
        env: spawnEnv({
          STELIS_URL: this.#stelisUrl,
          STELIS_TASK_ID: taskId,
          STELIS_CHAT_ID: chatId,
          STELIS_CORRELATION_ID: chatId,
        }),
      });
    } catch (err) {
      recordOutput?.(taskId, note(`bot session could not start: ${reason(err)}`));
      this.#finish(session, 1);
      await this.#report(session, 1, `The session could not start: ${reason(err)}`);
      return;
    }

    const exitCode = await exited;
    this.#finish(session, exitCode);
    await this.#report(session, exitCode);
  }

  async #report(session: Session, exitCode: number, failure?: string): Promise<void> {
    const { sessionLog } = this.#options;
    try {
      if (session.end === "done") {
        await sessionLog.succeeded(session.taskId, { exitCode, done: true });
      } else if (session.end === "stopped") {
        await sessionLog.failed(session.taskId, {
          exitCode,
          stopped: true,
          reason: "The session was stopped.",
        });
        return;
      } else if (exitCode === 0 && failure === undefined) {
        await sessionLog.succeeded(session.taskId, { exitCode });
      } else {
        await sessionLog.failed(
          session.taskId,
          failure === undefined ? { exitCode } : { exitCode, reason: failure },
        );
        return;
      }
      this.#chat(session.chatId).sessions?.push(session.taskId);
    } catch (err) {
      this.#warn(`Bot session "${session.taskId}" could not record its outcome: ${reason(err)}`);
    }
  }

  #finish(session: Session, exitCode: number): void {
    if (session.health.status === "exited") return;
    session.health.status = "exited";
    session.health.exitCode = exitCode;
    session.finishedAt = Date.now();
    this.#options.recordOutput?.(session.taskId, note(`bot session exited with code ${exitCode}`));
  }

  #prune(): void {
    const finished = [...this.#runs.values()]
      .filter((run) => run.finishedAt !== undefined)
      .sort((a, b) => a.finishedAt! - b.finishedAt!);
    let excess = finished.length - (this.#options.maxFinishedRuns ?? DEFAULT_MAX_FINISHED);
    for (const run of finished) {
      if (excess <= 0) break;
      this.#runs.delete(run.taskId);
      excess -= 1;
    }
  }
}

function note(text: string): string {
  return `\x1b[2m[stelis] ${text}\x1b[0m\r\n`;
}
