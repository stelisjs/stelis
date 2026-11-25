import { uuidv7 } from "uuidv7";
import type { AttachmentUrls } from "./attachment-urls.js";
import { isTerminal, type RunState } from "../../runs/projections/run-fold.js";
import type { Lineage } from "../../runs/definitions/reaction.js";
import { BOT_SESSION_RUN_TYPE } from "../../system/definitions/stelis-runs.js";
import type { ProcessHost } from "../../runs/ports/processes.js";
import {
  RunTerminal,
  replayThenFollow,
  type ReopenRefusal,
  type SessionHealth,
} from "../../runs/services/terminals.js";
import {
  botOrigin,
  botMessages,
  renderBotPrompt,
  resolveBotState,
  recentBotMessages,
  type BotDef,
  type BotSession,
  type BotSessionContext,
  type ChatMessage,
  type ResolvedBotState,
} from "../definitions/bot.js";
import {
  conversation,
  currentSession,
  type ChatState,
} from "../projections/chat-fold.js";
import { reason } from "../../../shared/reason.js";
import type { GetState } from "../../eventsourcing/definitions/projection.js";
import { note } from "../../runs/services/run-log-recorder.js";

export interface BotSessionLog {
  started(
    session: {
      runId: string;
      tags: {
        bot: string;
        chatId: string;
        threadId?: string;
        command: string;
        cwd?: string;
        reopenTerminal?: string;
      };
    },
    lineage: Lineage,
  ): Promise<void>;
  succeeded(runId: string, data: Record<string, unknown>): Promise<void>;
  failed(runId: string, data: Record<string, unknown>): Promise<void>;
}

export interface BotSessionChats {
  get(
    chatId: string,
  ): Pick<ChatState, "bot" | "messages" | "resetAt"> | undefined;
  eventIdOf(messageId: string): string | undefined;
}

export interface BotSessionBoard {
  get(runId: string): RunState | undefined;
  all(): RunState[];
}

export interface BotSessionHostOptions {
  attachmentUrls: Pick<AttachmentUrls, "forBot">;
  processes: ProcessHost;
  bots: readonly BotDef[];
  botRegistry?: { get(name: string): BotDef | undefined };
  chats: BotSessionChats;
  runBoard: BotSessionBoard;
  sessionLog: BotSessionLog;
  getState: GetState;
  recordOutput?(runId: string, chunk: string): void;
  warn?(message: string): void;
  killTimeoutMs?: number;
  maxFinishedRuns?: number;
}

const DEFAULT_KILL_TIMEOUT_MS = 3_000;
const DEFAULT_MAX_FINISHED = 20;
const BLANK_INHERITED_RUN_ENV = {
  STELIS_RUN_ID: "",
  STELIS_CHAT_ID: "",
  STELIS_CORRELATION_ID: "",
};

export interface RunningSession {
  runId: string;
  chatId: string;
  threadId?: string;
  bot: string;
  lastMessageId: string;
}

export interface NextMessageOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

interface Session {
  runId: string;
  chatId: string;
  threadId?: string;
  bot: BotDef;
  messages: readonly ChatMessage[];
  terminal: RunTerminal;
  health: SessionHealth;
  cwd?: string;
  lastMessageId: string;
  reopenTerminal?: string;
  reopened?: true;
  activity?: string;
  waiter?: (message: ChatMessage | undefined) => void;
  end?: "done" | "stopped";
  killTimer?: ReturnType<typeof setTimeout>;
  finishedAt?: number;
}

interface ChatRuntime {
  chatId: string;
  threadId?: string;
  running?: Session;
  queue: ChatMessage[];
}

/**
 * Spawns and supervises bot sessions. Nothing here throws at its caller after
 * `start`: a session that cannot be spawned fails its run and the chat moves on
 * to the next message.
 */
export class BotSessionHost {
  readonly #options: BotSessionHostOptions;
  readonly #attachmentUrls: Pick<AttachmentUrls, "forBot">;
  readonly #warn: (message: string) => void;
  readonly #bots = new Map<string, BotDef>();
  readonly #chats = new Map<string, ChatRuntime>();
  readonly #runs = new Map<string, Session>();
  readonly #inFlight = new Set<Promise<unknown>>();
  readonly #listeners = new Set<() => void>();
  #stelisUrl = "";
  #token = "";
  #started = false;
  #stopping = false;

  constructor(options: BotSessionHostOptions) {
    this.#options = options;
    this.#attachmentUrls = options.attachmentUrls;
    this.#warn = options.warn ?? (() => {});
    for (const bot of options.bots) {
      this.#bots.set(bot.id, bot);
    }
  }

  async start(stelisUrl: string, token = ""): Promise<void> {
    if (this.#started) {
      throw new Error("BotSessionHost is already started.");
    }
    this.#started = true;
    this.#stelisUrl = stelisUrl;
    this.#token = token;
    await this.sweep();
  }

  async stop(): Promise<void> {
    this.#stopping = true;
    for (const run of this.#runs.values()) {
      run.waiter?.(undefined);
      run.terminal.kill("SIGTERM");
    }
    const hardKill = setTimeout(() => {
      for (const run of this.#runs.values()) {
        run.terminal.kill("SIGKILL");
      }
    }, this.#options.killTimeoutMs ?? DEFAULT_KILL_TIMEOUT_MS);
    while (this.#inFlight.size > 0) {
      await Promise.all([...this.#inFlight].map((p) => p.catch(() => {})));
    }
    clearTimeout(hardKill);
  }

  /**
   * A session still running on the board was left by whatever killed the last
   * process. Failed, and its message is not re-run.
   */
  async sweep(): Promise<void> {
    for (const run of this.#options.runBoard.all()) {
      if (run.runType !== BOT_SESSION_RUN_TYPE || isTerminal(run.status)) {
        continue;
      }
      try {
        await this.#options.sessionLog.failed(run.runId, {
          reason: "The session did not survive the last `stelis start`.",
        });
      } catch (err) {
        this.#warn(
          `Bot session "${run.runId}" could not be failed at boot: ${reason(err)}`,
        );
      }
    }
  }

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
    const chat = this.#chat(message.chatId, message.threadId);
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
   * The next user message for the running session `runId`: the oldest queued
   * one at once, otherwise the next to arrive. Resolves undefined when the wait
   * elapses, the signal fires, or the session ends.
   */
  nextMessage(
    chatId: string,
    runId: string,
    options: NextMessageOptions = {},
  ): Promise<ChatMessage | undefined> {
    const chat = this.#runtimeOf(chatId, runId);
    const session = chat?.running;
    if (chat === undefined || session === undefined) {
      return Promise.resolve(undefined);
    }
    const queued = chat.queue.shift();
    if (queued !== undefined) {
      session.lastMessageId = queued.messageId;
      return Promise.resolve(queued);
    }
    if (options.signal?.aborted) {
      return Promise.resolve(undefined);
    }

    return new Promise((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const settle = (message: ChatMessage | undefined) => {
        if (session.waiter === settle) {
          session.waiter = undefined;
        }
        if (timer !== undefined) {
          clearTimeout(timer);
        }
        options.signal?.removeEventListener("abort", onAbort);
        resolve(message);
      };
      const onAbort = () => settle(undefined);
      session.waiter?.(undefined);
      session.waiter = settle;
      options.signal?.addEventListener("abort", onAbort, { once: true });
      if (options.timeoutMs !== undefined) {
        timer = setTimeout(() => settle(undefined), options.timeoutMs);
      }
    });
  }

  stopSession(chatId: string, threadId?: string): boolean {
    const session = this.#chats.get(threadId ?? chatId)?.running;
    if (session === undefined) {
      return false;
    }
    session.end = "stopped";
    this.#end(session);
    return true;
  }

  done(chatId: string, threadId?: string): boolean {
    const session = this.#chats.get(threadId ?? chatId)?.running;
    if (session === undefined) {
      return false;
    }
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

  status(
    chatId: string,
    threadId?: string,
  ): {
    running?: string;
    queued: number;
    queuedMessageIds: string[];
    waitingForMessage: boolean;
    activity?: string;
  } {
    const chat = this.#chats.get(threadId ?? chatId);
    return {
      running: chat?.running?.runId,
      queued: chat?.queue.length ?? 0,
      queuedMessageIds: chat?.queue.map((message) => message.messageId) ?? [],
      waitingForMessage: chat?.running?.waiter !== undefined,
      ...(chat?.running?.activity === undefined
        ? {}
        : { activity: chat.running.activity }),
    };
  }

  /**
   * What the running session `runId` is doing right now, shown until it is
   * cleared with undefined or the session ends. False when `runId` is not the
   * chat's running session.
   */
  activity(chatId: string, runId: string, text: string | undefined): boolean {
    const session = this.#runtimeOf(chatId, runId)?.running;
    if (session === undefined) {
      return false;
    }
    session.activity = text;
    this.#notify();
    return true;
  }

  session(runId: string): RunningSession | undefined {
    const run = this.#runs.get(runId);
    if (run === undefined || run.health.status !== "running" || run.reopened) {
      return undefined;
    }
    return {
      runId,
      chatId: run.chatId,
      ...(run.threadId === undefined ? {} : { threadId: run.threadId }),
      bot: run.bot.id,
      lastMessageId: run.lastMessageId,
    };
  }

  has(runId: string): boolean {
    return this.#runs.has(runId);
  }

  /** The messages the session `runId` was started to answer. */
  startedWith(runId: string): readonly ChatMessage[] {
    return this.#runs.get(runId)?.messages ?? [];
  }

  snapshot(): SessionHealth[] {
    return [...this.#runs.values()].map(
      ({ health, terminal, reopenTerminal }) => ({
        ...health,
        ...(reopenTerminal === undefined ? {} : { reopenable: true }),
        uptimeMs:
          terminal.startedAt === undefined
            ? undefined
            : Date.now() - terminal.startedAt,
      }),
    );
  }

  scrollback(runId: string): readonly string[] {
    return this.#existing(runId).terminal.scrollback();
  }

  attach(runId: string, listener: (chunk: string) => void): () => void {
    return replayThenFollow(this, runId, listener);
  }

  /**
   * Spawns the finished session's `reopenTerminal` command in its kept terminal.
   * Returns why nothing was spawned, or undefined once it was. The process works
   * nothing and reports nothing: it closes when the human closes it.
   */
  reopen(runId: string): ReopenRefusal | undefined {
    const state = this.#options.runBoard.get(runId);
    if (state === undefined || state.runType !== BOT_SESSION_RUN_TYPE) {
      return "unknown-run";
    }
    let run = this.#runs.get(runId);
    const recorded = state.tags["reopenTerminal"];
    const command =
      run?.reopenTerminal ??
      (typeof recorded === "string" ? recorded : undefined);
    if (command === undefined) {
      return "not-declared";
    }
    if (!isTerminal(state.status)) {
      return "not-finished";
    }
    if (run?.health.status === "running") {
      return "already-open";
    }
    if (!this.#started || this.#stopping) {
      return "unavailable";
    }

    if (run === undefined) {
      const botId = String(state.tags["bot"]);
      const bot =
        this.#options.botRegistry?.get(botId) ?? this.#bots.get(botId);
      if (bot === undefined) {
        return "unavailable";
      }
      const recordedCwd = state.tags["cwd"];
      const recordedThread = state.tags["threadId"];
      run = {
        runId,
        chatId: String(state.tags["chatId"]),
        ...(typeof recordedThread === "string"
          ? { threadId: recordedThread }
          : {}),
        bot,
        messages: [],
        terminal: new RunTerminal(runId, this.#warn),
        health: { runId, runType: BOT_SESSION_RUN_TYPE, status: "exited" },
        cwd: typeof recordedCwd === "string" ? recordedCwd : undefined,
        lastMessageId: "",
        reopenTerminal: command,
      };
      const { recordOutput } = this.#options;
      if (recordOutput !== undefined) {
        run.terminal.subscribe((chunk) => recordOutput(runId, chunk));
      }
      this.#runs.set(runId, run);
    }

    const session = run;
    this.#options.recordOutput?.(
      runId,
      note(`bot "${session.bot.id}" reopened: ${command}`),
    );
    session.reopened = true;
    session.health = {
      runId,
      runType: BOT_SESSION_RUN_TYPE,
      status: "running",
    };
    session.finishedAt = undefined;
    this.#notify();

    let exited: Promise<number>;
    try {
      exited = session.terminal.spawn(this.#options.processes, {
        label: runId,
        command,
        cwd: session.cwd,
        vars: {
          STELIS_URL: this.#stelisUrl,
          STELIS_TOKEN: this.#token,
          ...BLANK_INHERITED_RUN_ENV,
        },
      });
    } catch (err) {
      this.#warn(
        `Reopen for bot session "${runId}" could not start: ${reason(err)}`,
      );
      this.#options.recordOutput?.(
        runId,
        note(`reopen could not start: ${reason(err)}`),
      );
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

  subscribe(runId: string, listener: (chunk: string) => void): () => void {
    return this.#existing(runId).terminal.subscribe(listener);
  }

  input(runId: string, data: string): void {
    this.#existing(runId).terminal.input(data);
  }

  resize(runId: string, cols: number, rows: number): void {
    this.#existing(runId).terminal.resize(cols, rows);
  }

  #existing(runId: string): Session {
    const run = this.#runs.get(runId);
    if (!run) {
      throw new Error(`No bot session "${runId}".`);
    }
    return run;
  }

  #chat(chatId: string, threadId?: string): ChatRuntime {
    let chat = this.#chats.get(threadId ?? chatId);
    if (chat === undefined) {
      chat = {
        chatId,
        ...(threadId === undefined ? {} : { threadId }),
        queue: [],
      };
      this.#chats.set(threadId ?? chatId, chat);
    }
    return chat;
  }

  #runtimeOf(chatId: string, runId: string): ChatRuntime | undefined {
    const session = this.#runs.get(runId);
    if (session === undefined || session.chatId !== chatId) {
      return undefined;
    }
    const chat = this.#chats.get(session.threadId ?? chatId);
    return chat?.running === session ? chat : undefined;
  }

  #start(chat: ChatRuntime, messages: ChatMessage[]): void {
    const message = messages[messages.length - 1]!;
    if (!this.#started || this.#stopping) {
      this.#warn(
        `Chat "${chat.chatId}": message ${message.messageId} arrived with no host to run it.`,
      );
      return;
    }
    const state = this.#options.chats.get(chat.chatId);
    const bot =
      state === undefined
        ? undefined
        : (this.#options.botRegistry?.get(state.bot) ??
          this.#bots.get(state.bot));
    if (state === undefined || bot === undefined) {
      this.#warn(
        `Chat "${chat.chatId}": no bot "${state?.bot ?? "?"}" is configured to answer message ${message.messageId}.`,
      );
      return;
    }

    const runId = uuidv7();
    const session: Session = {
      runId,
      chatId: chat.chatId,
      ...(chat.threadId === undefined ? {} : { threadId: chat.threadId }),
      bot,
      terminal: new RunTerminal(runId, this.#warn),
      health: { runId, runType: BOT_SESSION_RUN_TYPE, status: "running" },
      lastMessageId: message.messageId,
      messages,
    };
    chat.running = session;
    this.#runs.set(runId, session);
    this.#notify();

    const execution = this.#execute(session, messages)
      .catch((err: unknown) => {
        this.#warn(
          `Bot session "${runId}" for chat "${chat.chatId}" failed: ${reason(err)}`,
        );
      })
      .finally(() => {
        if (chat.running === session) {
          chat.running = undefined;
        }
        session.waiter?.(undefined);
        if (session.killTimer !== undefined) {
          clearTimeout(session.killTimer);
        }
        this.#inFlight.delete(execution);
        this.#prune();
        this.#notify();
        this.#next(chat);
      });
    this.#inFlight.add(execution);
  }

  #next(chat: ChatRuntime): void {
    if (
      this.#stopping ||
      chat.running !== undefined ||
      chat.queue.length === 0
    ) {
      return;
    }
    this.#start(chat, chat.queue.splice(0));
  }

  async #execute(session: Session, messages: ChatMessage[]): Promise<void> {
    const forBot = (message: ChatMessage) =>
      this.#attachmentUrls.forBot(message);
    const message = forBot(messages[messages.length - 1]!);
    const { bot, runId, chatId, threadId } = session;
    const now = Date.now();
    const chat = this.#options.chats.get(chatId);
    const all = () => this.#options.chats.get(chatId)?.messages ?? [];
    const history = conversation(all(), threadId);
    const root =
      threadId === undefined
        ? undefined
        : all().find((m) => m.messageId === threadId);
    const continued =
      threadId !== undefined
        ? history.filter((m) => m.threadId !== undefined)
        : bot.continuesRootChat && chat !== undefined
          ? currentSession(chat)
          : [];
    const base: Omit<BotSessionContext, "cwd" | "resume"> = {
      chatId,
      runId,
      botName: bot.name,
      stelisUrl: this.#stelisUrl,
      message,
      ...(root === undefined ? {} : { thread: { root: forBot(root) } }),
      history: async () => conversation(all(), threadId).map(forBot),
      getPendingMessages: () => botMessages(messages.map(forBot)),
      getMessages: ({ withinMs }) =>
        botMessages(
          recentBotMessages(history, messages, withinMs, now).map(forBot),
        ),
    };
    let command = "";
    let preparationFailure: string | undefined;
    try {
      const cwd =
        typeof bot.cwd === "function"
          ? await bot.cwd(
              { ...base, getState: this.#options.getState },
              bot.config,
            )
          : bot.cwd;
      session.cwd = cwd;
      const resume = this.#resumable(continued, cwd);
      const context: BotSessionContext = {
        ...base,
        ...(cwd === undefined ? {} : { cwd }),
        ...(resume === undefined ? {} : { resume }),
      };
      const state = await resolveBotState(bot, context);
      if (session.end !== undefined || this.#stopping) {
        this.#runs.delete(runId);
        return;
      }
      const botSession = {
        ...context,
        prompt: renderBotPrompt(bot, chatId, runId, state, {
          ...context,
          messages: context.getPendingMessages(),
        }),
      };
      command = renderSessionCommand(bot, botSession, state);
      session.reopenTerminal = renderReopenTerminal(bot, botSession, state);
    } catch (err) {
      preparationFailure = `The session could not be prepared: ${reason(err)}`;
    }
    if (session.end !== undefined || this.#stopping) {
      this.#runs.delete(runId);
      return;
    }

    const lineage: Lineage = {
      origin: botOrigin(bot.id),
      correlationId: chatId,
      causationId: this.#options.chats.eventIdOf(message.messageId),
    };
    await this.#options.sessionLog.started(
      {
        runId,
        tags: {
          bot: bot.id,
          chatId,
          ...(threadId === undefined ? {} : { threadId }),
          command,
          ...(session.cwd === undefined ? {} : { cwd: session.cwd }),
          ...(session.reopenTerminal === undefined
            ? {}
            : { reopenTerminal: session.reopenTerminal }),
        },
      },
      lineage,
    );

    const { recordOutput } = this.#options;
    if (recordOutput !== undefined) {
      recordOutput(runId, note(sessionSource(bot.id, chatId, command)));
      session.terminal.subscribe((chunk) => recordOutput(runId, chunk));
    }

    if (preparationFailure !== undefined) {
      this.#finish(session, 1);
      await this.#report(session, 1, preparationFailure);
      return;
    }

    if (session.end !== undefined) {
      this.#finish(session, 1);
      await this.#report(session, 1);
      return;
    }

    let exited: Promise<number>;
    try {
      exited = session.terminal.spawn(this.#options.processes, {
        label: runId,
        command,
        cwd: session.cwd,
        vars: {
          STELIS_URL: this.#stelisUrl,
          STELIS_TOKEN: this.#token,
          STELIS_RUN_ID: runId,
          STELIS_CHAT_ID: chatId,
          STELIS_CORRELATION_ID: chatId,
        },
      });
    } catch (err) {
      recordOutput?.(
        runId,
        note(`bot session could not start: ${reason(err)}`),
      );
      this.#finish(session, 1);
      await this.#report(
        session,
        1,
        `The session could not start: ${reason(err)}`,
      );
      return;
    }

    const exitCode = await exited;
    this.#finish(session, exitCode);
    await this.#report(session, exitCode);
  }

  #resumable(
    continued: readonly ChatMessage[],
    cwd: string | undefined,
  ): string | undefined {
    const runIds = continued.flatMap(({ from, runId }) =>
      from === "bot" && runId ? [runId] : [],
    );
    const elsewhere = runIds.findLastIndex(
      (runId) => this.#options.runBoard.get(runId)?.tags["cwd"] !== cwd,
    );
    return runIds[elsewhere + 1];
  }

  async #report(
    session: Session,
    exitCode: number,
    failure?: string,
  ): Promise<void> {
    const { sessionLog } = this.#options;
    try {
      if (session.end === "done") {
        await sessionLog.succeeded(session.runId, { exitCode, done: true });
      } else if (session.end === "stopped") {
        await sessionLog.failed(session.runId, {
          exitCode,
          stopped: true,
          reason: "The session was stopped.",
        });
      } else if (exitCode === 0 && failure === undefined) {
        await sessionLog.succeeded(session.runId, { exitCode });
      } else {
        await sessionLog.failed(
          session.runId,
          failure === undefined ? { exitCode } : { exitCode, reason: failure },
        );
      }
    } catch (err) {
      this.#warn(
        `Bot session "${session.runId}" could not record its outcome: ${reason(err)}`,
      );
    }
  }

  #finish(session: Session, exitCode: number): void {
    if (session.health.status === "exited") {
      return;
    }
    session.health.status = "exited";
    session.health.exitCode = exitCode;
    session.finishedAt = Date.now();
    this.#options.recordOutput?.(
      session.runId,
      note(`bot session exited with code ${exitCode}`),
    );
  }

  #prune(): void {
    const finished = [...this.#runs.values()]
      .filter((run) => run.finishedAt !== undefined)
      .sort((a, b) => a.finishedAt! - b.finishedAt!);
    let excess =
      finished.length - (this.#options.maxFinishedRuns ?? DEFAULT_MAX_FINISHED);
    for (const run of finished) {
      if (excess <= 0) {
        break;
      }
      this.#runs.delete(run.runId);
      excess -= 1;
    }
  }
}

function renderSessionCommand<State extends Record<string, unknown>>(
  bot: BotDef<State>,
  botSession: BotSession,
  state: ResolvedBotState<State>,
): string {
  const command =
    typeof bot.newSession === "function"
      ? bot.newSession(botSession, state, bot.config)
      : bot.newSession;
  if (typeof command !== "string") {
    throw new TypeError(`Bot "${bot.name}" CLI must return a shell string.`);
  }
  return command;
}

function renderReopenTerminal<State extends Record<string, unknown>>(
  bot: BotDef<State>,
  botSession: BotSession,
  state: ResolvedBotState<State>,
): string | undefined {
  const reopenTerminal =
    typeof bot.reopenTerminal === "function"
      ? bot.reopenTerminal(botSession, state, bot.config)
      : bot.reopenTerminal;
  if (reopenTerminal !== undefined && typeof reopenTerminal !== "string") {
    throw new TypeError(
      `Bot "${bot.name}" reopenTerminal must return a shell string.`,
    );
  }
  return reopenTerminal;
}

function sessionSource(botId: string, chatId: string, command: string): string {
  const source = `bot "${botId}" in chat ${chatId}`;
  return command === "" ? source : `${source}: ${command}`;
}
