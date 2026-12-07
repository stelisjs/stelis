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
  type BotDef,
  type BotSession,
  type ChannelMessage,
} from "../definitions/bot.js";
import { botInChannel, type ChannelDef } from "../definitions/channel.js";
import {
  conversationDirectory,
  type ChannelState,
} from "../projections/channel-fold.js";
import type { BotSessionEntry } from "../projections/bot-sessions.js";
import { renderBotPrompt } from "./bot-prompt.js";
import { reason } from "../../../shared/reason.js";
import type { AgentsConfig } from "../../config/definitions/agents.js";
import { note } from "../../runs/services/run-log-recorder.js";

export interface BotSessionLog {
  started(
    session: {
      runId: string;
      tags: {
        bot: string;
        channelId: string;
        threadId?: string;
        sessionId?: string;
        lastMessageId?: string;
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

export interface BotSessionChannels {
  get(channelId: string): ChannelState | undefined;
  forBot(bot: string): ChannelState[];
  session(
    bot: string,
    channelId: string,
    threadId?: string,
  ): BotSessionEntry | undefined;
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
  channels: BotSessionChannels;
  channelDefs?: readonly ChannelDef[];
  runBoard: BotSessionBoard;
  sessionLog: BotSessionLog;
  /** The config's `agents`, with absolute paths; a bot's sessions start with the entry of its agent. */
  agents?: AgentsConfig;
  /** Without it, every directory is taken to exist. */
  directoryExists?(path: string): boolean;
  recordOutput?(runId: string, chunk: string): void;
  warn?(message: string): void;
  killTimeoutMs?: number;
  maxFinishedRuns?: number;
}

const DEFAULT_KILL_TIMEOUT_MS = 3_000;
const DEFAULT_MAX_FINISHED = 20;
const BLANK_INHERITED_RUN_ENV = {
  STELIS_RUN_ID: "",
  STELIS_CHANNEL_ID: "",
  STELIS_CORRELATION_ID: "",
};

export interface RunningSession {
  runId: string;
  channelId: string;
  threadId?: string;
  bot: string;
  lastMessageId: string;
}

interface Session {
  runId: string;
  channelId: string;
  threadId?: string;
  bot: BotDef;
  messages: readonly ChannelMessage[];
  prompt?: string;
  terminal: RunTerminal;
  health: SessionHealth;
  cwd?: string;
  lastMessageId: string;
  reopenTerminal?: string;
  reopened?: true;
  activity?: string;
  end?: "done" | "stopped";
  killTimer?: ReturnType<typeof setTimeout>;
  finishedAt?: number;
}

interface Conversation {
  bot: string;
  channelId: string;
  threadId?: string;
  running?: Session;
  queue: ChannelMessage[];
}

function conversationKey(
  bot: string,
  channelId: string,
  threadId?: string,
): string {
  return `${bot}\n${threadId ?? channelId}`;
}

/**
 * Spawns and supervises bot sessions. Nothing here throws at its caller after
 * `start`: a session that cannot be spawned fails its run and the conversation moves on
 * to the next message.
 */
export class BotSessionHost {
  readonly #options: BotSessionHostOptions;
  readonly #attachmentUrls: Pick<AttachmentUrls, "forBot">;
  readonly #warn: (message: string) => void;
  readonly #bots = new Map<string, BotDef>();
  readonly #conversations = new Map<string, Conversation>();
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
   * Messages of one conversation the channel board has folded that notify
   * `bot`. A running session leaves them queued for the next, and an idle
   * conversation starts one session with them at once.
   */
  received(
    bot: string,
    message: ChannelMessage,
    ...more: ChannelMessage[]
  ): void {
    const conversation = this.#conversation(
      bot,
      message.channelId,
      message.threadId,
    );
    if (conversation.running === undefined) {
      this.#start(conversation, [message, ...more]);
      return;
    }
    conversation.queue.push(message, ...more);
    this.#notify();
  }

  /** Stops every bot's running session in the conversation. */
  stopSession(channelId: string, threadId?: string): boolean {
    const running = this.#conversationsIn(channelId, threadId).flatMap(
      ({ running }) => (running === undefined ? [] : [running]),
    );
    for (const session of running) {
      session.end = "stopped";
      this.#end(session);
    }
    return running.length > 0;
  }

  done(runId: string): boolean {
    const session = this.#running(runId);
    if (session === undefined) {
      return false;
    }
    session.end ??= "done";
    this.#end(session);
    return true;
  }

  #end(session: Session): void {
    session.terminal.kill("SIGTERM");
    session.killTimer ??= setTimeout(
      () => session.terminal.kill("SIGKILL"),
      this.#options.killTimeoutMs ?? DEFAULT_KILL_TIMEOUT_MS,
    );
  }

  status(
    channelId: string,
    threadId?: string,
  ): {
    running?: string;
    queued: number;
    queuedMessageIds: string[];
    activity?: string;
  } {
    const conversations = this.#conversationsIn(channelId, threadId);
    const running = conversations.find(({ running }) => running)?.running;
    const queuedMessageIds = [
      ...new Set(
        conversations.flatMap(({ queue }) =>
          queue.map((message) => message.messageId),
        ),
      ),
    ];
    return {
      ...(running === undefined ? {} : { running: running.runId }),
      queued: queuedMessageIds.length,
      queuedMessageIds,
      ...(running?.activity === undefined
        ? {}
        : { activity: running.activity }),
    };
  }

  /**
   * What the running session `runId` is doing right now, shown until it is
   * cleared with undefined or the session ends. False when `runId` is not a
   * running session.
   */
  activity(runId: string, text: string | undefined): boolean {
    const session = this.#running(runId);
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
      channelId: run.channelId,
      ...(run.threadId === undefined ? {} : { threadId: run.threadId }),
      bot: run.bot.id,
      lastMessageId: run.lastMessageId,
    };
  }

  has(runId: string): boolean {
    return this.#runs.has(runId);
  }

  /** The prompt the session `runId` was started with. */
  prompt(runId: string): string | undefined {
    return this.#runs.get(runId)?.prompt;
  }

  /** The messages the session `runId` was started to answer. */
  startedWith(runId: string): readonly ChannelMessage[] {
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
      const bot = this.#botIn(
        String(state.tags["bot"]),
        String(state.tags["channelId"]),
      );
      if (bot === undefined) {
        return "unavailable";
      }
      const recordedCwd = state.tags["cwd"];
      const recordedThread = state.tags["threadId"];
      run = {
        runId,
        channelId: String(state.tags["channelId"]),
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

  #botIn(botId: string, channelId: string): BotDef | undefined {
    const bot = this.#options.botRegistry?.get(botId) ?? this.#bots.get(botId);
    if (bot === undefined) {
      return undefined;
    }
    return botInChannel(
      bot,
      this.#options.channelDefs?.find((def) => def.id === channelId),
    );
  }

  #conversation(
    bot: string,
    channelId: string,
    threadId?: string,
  ): Conversation {
    const key = conversationKey(bot, channelId, threadId);
    let conversation = this.#conversations.get(key);
    if (conversation === undefined) {
      conversation = {
        bot,
        channelId,
        ...(threadId === undefined ? {} : { threadId }),
        queue: [],
      };
      this.#conversations.set(key, conversation);
    }
    return conversation;
  }

  #conversationsIn(channelId: string, threadId?: string): Conversation[] {
    return [...this.#conversations.values()].filter(
      (conversation) =>
        conversation.channelId === channelId &&
        conversation.threadId === threadId,
    );
  }

  #running(runId: string): Session | undefined {
    const session = this.#runs.get(runId);
    if (session === undefined) {
      return undefined;
    }
    const conversation = this.#conversations.get(
      conversationKey(session.bot.id, session.channelId, session.threadId),
    );
    return conversation?.running === session ? session : undefined;
  }

  #start(conversation: Conversation, messages: ChannelMessage[]): void {
    const message = messages[messages.length - 1]!;
    if (!this.#started || this.#stopping) {
      this.#warn(
        `Channel "${conversation.channelId}": message ${message.messageId} arrived with no host to run it.`,
      );
      return;
    }
    const bot = this.#botIn(conversation.bot, conversation.channelId);
    if (bot === undefined) {
      this.#warn(
        `Channel "${conversation.channelId}": no bot "${conversation.bot}" is configured to answer message ${message.messageId}.`,
      );
      return;
    }

    const runId = uuidv7();
    const session: Session = {
      runId,
      channelId: conversation.channelId,
      ...(conversation.threadId === undefined
        ? {}
        : { threadId: conversation.threadId }),
      bot,
      terminal: new RunTerminal(runId, this.#warn),
      health: { runId, runType: BOT_SESSION_RUN_TYPE, status: "running" },
      lastMessageId: message.messageId,
      messages,
    };
    conversation.running = session;
    this.#runs.set(runId, session);
    this.#notify();

    const execution = this.#execute(session, messages)
      .catch((err: unknown) => {
        this.#warn(
          `Bot session "${runId}" for channel "${conversation.channelId}" failed: ${reason(err)}`,
        );
      })
      .finally(() => {
        if (conversation.running === session) {
          conversation.running = undefined;
        }
        if (session.killTimer !== undefined) {
          clearTimeout(session.killTimer);
        }
        this.#inFlight.delete(execution);
        this.#prune();
        this.#notify();
        this.#next(conversation);
      });
    this.#inFlight.add(execution);
  }

  #next(conversation: Conversation): void {
    if (
      this.#stopping ||
      conversation.running !== undefined ||
      conversation.queue.length === 0
    ) {
      return;
    }
    this.#start(conversation, conversation.queue.splice(0));
  }

  async #execute(session: Session, messages: ChannelMessage[]): Promise<void> {
    const { bot, runId, channelId, threadId } = session;
    const { channels } = this.#options;
    const message = messages[messages.length - 1]!;
    let command = "";
    let sessionId: string | undefined;
    let lastMessageId: string | undefined;
    let preparationFailure: string | undefined;
    try {
      const channel = channels.get(channelId);
      if (channel === undefined) {
        throw new Error(`Channel "${channelId}" is not open.`);
      }
      const directory = conversationDirectory(channel, threadId);
      const agent =
        bot.agent === undefined ? undefined : this.#options.agents?.[bot.agent];
      const cwd = directory ?? agent?.cwd;
      session.cwd = cwd;
      const entry = channels.session(bot.id, channelId, threadId);
      const resumed =
        entry !== undefined && entry.turns < bot.maxTurns ? entry : undefined;
      const rendered = renderBotPrompt({
        bot,
        channel,
        ...(threadId === undefined ? {} : { threadId }),
        messages,
        ...(resumed === undefined ? {} : { resumed }),
        subscribed: channels.forBot(bot.id),
        now: Date.now(),
        forBot: (each) => this.#attachmentUrls.forBot(each),
      });
      lastMessageId = rendered.lastSeenMessageId;
      session.prompt = rendered.prompt;
      const botSession: BotSession = {
        prompt: rendered.prompt,
        runId,
        ...(resumed === undefined ? {} : { resume: resumed.sessionId }),
        ...(cwd === undefined ? {} : { cwd }),
        channelId,
        ...(threadId === undefined ? {} : { threadId }),
        mcpTools: bot.mcpTools,
        ...(agent === undefined ? {} : { agent }),
      };
      command = renderCli(bot, "newSession", botSession) ?? "";
      session.reopenTerminal = renderCli(bot, "reopenTerminal", botSession);
      if (cwd === undefined && bot.agent !== undefined) {
        throw new Error(
          `Bot "${bot.id}" has no directory to work in: the conversation has none and agents.${bot.agent} has no cwd.`,
        );
      }
      if (cwd !== undefined && this.#options.directoryExists?.(cwd) === false) {
        throw new Error(
          `The ${directory !== undefined ? "conversation's" : "agent's"} directory "${cwd}" does not exist.`,
        );
      }
      sessionId = resumed?.sessionId ?? runId;
    } catch (err) {
      preparationFailure = `The session could not be prepared: ${reason(err)}`;
    }
    if (session.end !== undefined || this.#stopping) {
      this.#runs.delete(runId);
      return;
    }

    const lineage: Lineage = {
      origin: botOrigin(bot.id),
      correlationId: channelId,
      causationId: channels.eventIdOf(message.messageId),
    };
    await this.#options.sessionLog.started(
      {
        runId,
        tags: {
          bot: bot.id,
          channelId,
          ...(threadId === undefined ? {} : { threadId }),
          ...(sessionId === undefined ? {} : { sessionId }),
          ...(lastMessageId === undefined ? {} : { lastMessageId }),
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
      recordOutput(runId, note(sessionSource(bot.id, channelId, command)));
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
          STELIS_CHANNEL_ID: channelId,
          STELIS_CORRELATION_ID: channelId,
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

function renderCli(
  bot: BotDef,
  key: "newSession" | "reopenTerminal",
  session: BotSession,
): string | undefined {
  const source = bot[key];
  const command =
    typeof source === "function" ? source(session, bot.config) : source;
  if (command !== undefined && typeof command !== "string") {
    throw new TypeError(`Bot "${bot.name}" ${key} must return a shell string.`);
  }
  return command;
}

function sessionSource(
  botId: string,
  channelId: string,
  command: string,
): string {
  const source = `bot "${botId}" in channel ${channelId}`;
  return command === "" ? source : `${source}: ${command}`;
}
