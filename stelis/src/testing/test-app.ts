import { AsyncLocalStorage } from "node:async_hooks";
import { statSync } from "node:fs";
import type { z } from "zod";
import { createStelisServer } from "../adapters/http/express/app.js";
import {
  buildRoleSnapshots,
  buildSnapshots,
} from "../core/eventsourcing/services/snapshots.js";
import { AttachmentUrls } from "../core/bots/services/attachment-urls.js";
import {
  toolName,
  type BotChannelMessage,
  type ThreadToolName,
} from "../core/bots/definitions/bot.js";
import { BotSessionHost } from "../core/bots/services/bot-session-host.js";
import { ChannelBoard } from "../core/bots/services/channel-board.js";
import {
  ChatService,
  type BotChannelView,
} from "../core/bots/services/chat-service.js";
import { BotRegistry } from "../core/bots/services/bot-registry.js";
import {
  botTriggerCatalogue,
  pluginTools,
} from "../core/config/definitions/plugin.js";
import { BotTriggerWatcher } from "../core/bots/services/bot-trigger-watcher.js";
import type { TriggerToolName } from "../core/bots/definitions/bot-trigger.js";
import { channelHandlers } from "../core/bots/handlers/chat-handlers.js";
import { chatQueryHandlers } from "../core/bots/handlers/chat-queries.js";
import { runHandlers } from "../core/runs/handlers/run-handlers.js";
import { pluginHandlers } from "../core/plugins/handlers/plugin-handlers.js";
import { PluginOptions } from "../core/plugins/services/plugin-options.js";
import { PluginSettings } from "../core/plugins/services/plugin-settings.js";
import { registryHandler } from "../core/eventsourcing/handlers/registry-handler.js";
import { listWorkflowsHandler } from "../core/workflows/definitions/workflow.js";
import {
  resolveConfig,
  type StelisConfig,
} from "../core/config/services/config.js";
import {
  buildCommandRegistry,
  buildQueryRegistry,
  type CommandDef,
  type CommandOutcome,
  type CommandReceipt,
  type PendingCommand,
  type PendingQuery,
  type QueryDef,
} from "../core/eventsourcing/definitions/command.js";
import {
  buildEventRegistry,
  type Envelope,
  type PendingEvent,
} from "../core/eventsourcing/definitions/event.js";
import { EventLog } from "../core/eventsourcing/services/event-log.js";
import { createLogGetState } from "../core/eventsourcing/services/get-state.js";
import { Queries } from "../core/eventsourcing/services/queries.js";
import { ReadModels } from "../core/eventsourcing/services/read-models.js";
import { NodeSqlite } from "../adapters/sqlite/node-sqlite.js";
import { readFolderMcp } from "../adapters/fs/folder-mcp.js";
import {
  isSqliteReadModel,
  SqliteReadModelDatabase,
} from "../adapters/sqlite/read-model-database.js";
import {
  kindsOf,
  typeNames,
  type GetState,
  type GetStateOptions,
  type Projection,
} from "../core/eventsourcing/definitions/projection.js";
import type { BotToolResult } from "../core/eventsourcing/services/send-command.js";
import type { ProcessHost, ProcessSpec } from "../core/runs/ports/processes.js";
import { RunAlreadyTerminal } from "../core/runs/errors/run-errors.js";
import { RunBoard } from "../core/runs/services/run-board.js";
import { RunService } from "../core/runs/services/run-service.js";
import { StepCancelled } from "../core/runs/errors/run-errors.js";
import type {
  Lineage,
  StelisHost,
  StepExecution,
  StepExecutor,
  StepRun,
  StepRunOptions,
} from "../core/runs/definitions/reaction.js";
import { ReactionRouter } from "../core/runs/services/reaction-router.js";
import { provideAsyncContext } from "../core/eventsourcing/services/send-scope.js";
import {
  RunStarted,
  StepExited,
  stelisEvents,
  type Subscription,
} from "../core/system/events/stelis-events.js";
import {
  stelisCommands,
  stelisQueries,
} from "../core/system/commands/stelis-commands.js";
import {
  BOT_SESSION_RUN_TYPE,
  STEP_RUN_TYPE,
} from "../core/system/definitions/stelis-runs.js";
import {
  SessionLauncher,
  type SessionTitles,
} from "../core/sessions/services/session-launcher.js";
import { reason } from "../shared/reason.js";
import { FakeProcessHost, type FakeProcess } from "./fake-process-host.js";
import { MemoryAttachmentStore } from "./memory-attachment-store.js";
import { MemoryStore, tick } from "./memory-store.js";

/** A handler step as {@link TestAppOptions.steps} sees it, with its command resolved. */
export interface TestStep {
  runId: string;
  commandId: string;
  handler: string;
  command: string;
  /** What the handler tagged the step's run with. */
  tags: Record<string, unknown>;
  cwd?: string;
}

/** A bot session as a {@link FakeBot} drives it, in place of the agent its command would run. */
export interface FakeBotSession {
  runId: string;
  bot: string;
  channelId: string;
  /** The prompt the bot's command was given. */
  prompt: string;
  /** The messages the session was started to answer. */
  messages: readonly BotChannelMessage[];
  /** Calls one of the bot's tools, as the agent would over MCP. */
  tool<Schema extends z.ZodType>(
    tool: CommandDef<string, Schema> | QueryDef<string, Schema>,
    input: z.input<Schema>,
  ): Promise<BotToolResult>;
  /** Replies in the session's channel; `done` marks the work finished. */
  say(content: string, options?: { done?: true }): Promise<void>;
  /** Sends to a channel id, as the agent's `sendMessage` would. */
  sendMessage(
    channelId: string,
    content: string,
    options?: { done?: true },
  ): Promise<void>;
  /** As the agent's `getMessages`: the latest `size` messages of a channel, oldest first. */
  getMessages(channelId: string, size?: number): BotChannelMessage[];
  listChannels(): BotChannelView[];
  joinChannel(
    channelId: string,
    notify?: Subscription["notify"],
  ): Promise<{ channelId: string; notify: Subscription["notify"] }>;
  leaveChannel(channelId: string): Promise<{ channelId: string }>;
  /** Calls `openThread`, `forwardMessages`, `setThreadStatus` or `setSubscription`. */
  thread(name: ThreadToolName, input: unknown): Promise<BotToolResult>;
  /** Calls `listTriggers`, `setTrigger` or `removeTrigger`, which a bot made in the chat has. */
  trigger(name: TriggerToolName, input?: unknown): Promise<BotToolResult>;
}

/** Plays a bot's session: it exits 0 once this resolves, and 1 if it throws. */
export type FakeBot = (session: FakeBotSession) => void | Promise<void>;

export interface TestAppOptions {
  /**
   * What each handler step did. A plain step resolves with the `exitCode`
   * (0 when absent) and `output` returned; a step with `endOn` exits with the `exitCode` before
   * its entry arrives, and ends on the entry while the script is pending. A
   * throw stands for a cancelled step: the run fails with the error's message
   * as its `reason`, and so does the command that ran the step. A handler that completes the run
   * through `ctx.runs` first settles it instead. `ctx.kill` appends the
   * step's `stelis.StepExited` with code 143 while its process would still
   * run: before its outcome, or after a `keepAlive` step succeeded.
   */
  steps?: (
    step: TestStep,
  ) => Record<string, unknown> | Promise<Record<string, unknown>>;
  /** Fake bots by bot id. A session of any other bot runs until a test exits its process. */
  bots?: Record<string, FakeBot>;
  /** Claude's session titles; without them, sessions keep no title and none is read. */
  titles?: SessionTitles & { interval?: number };
  /** Makes a path from the app's root absolute for `stelis.RunAgentSession`; without it, a path stays as it is. */
  appPath?: (path: string) => string;
}

export interface TestApp {
  /**
   * Appends the command, for the run `runId` names if given, and resolves with
   * its outcome once its handler ends.
   */
  send(
    command: PendingCommand,
    options?: { runId?: string },
  ): Promise<CommandOutcome>;
  /** Appends the command as {@link send} does, and resolves with its receipt without waiting. */
  append(
    command: PendingCommand,
    options?: { runId?: string },
  ): Promise<CommandReceipt>;
  /**
   * Resolves once the command's handler has returned, or the command is
   * queued behind another or in a step that ends on an entry. Gives up after
   * 10 seconds.
   */
  idle(commandId: string): Promise<void>;
  /** Ends the turn of a session's run as Claude's Stop hook does, with its last message. */
  endTurn(runId: string, message?: string): Promise<void>;
  /**
   * Resolves with the query's answer, asked once every read model has applied the
   * log; a throw rejects with its reason. Nothing is appended.
   */
  query<Result>(query: PendingQuery<unknown, Result>): Promise<Result>;
  emit(event: PendingEvent): Promise<Envelope>;
  /**
   * Appends the events as history: process managers react to them no more
   * than to the events in the log when the app started.
   */
  remember(events: readonly PendingEvent[]): Promise<void>;
  /** Every event and command in the log, in order. */
  events(): Promise<Envelope[]>;
  /** Every event and command appended so far, kept in step with the log as it grows. */
  readonly log: readonly Envelope[];
  /** Calls `listener` with each event and command appended from now on. */
  subscribe(listener: (entry: Envelope) => void): () => void;
  /**
   * Makes every read of `projection`, by a handler or by the test, start from a
   * copy of `state` instead of its `initial()`, reducing only events appended
   * from now on. The log stays as it is.
   */
  seed<State>(projection: Projection<State>, state: State): void;
  /** The projection reduced over `log` as it stands, from its seed if it has one. */
  state<State>(projection: Projection<State>): State;
  getState: GetState;
  /** The bot session processes: `sessions.processes[0].exit(0)` ends the first session. */
  sessions: FakeProcessHost;
  /** Fails the bot sessions still running, as the next `stelis start` does when it boots. */
  sweepSessions(): Promise<void>;
  /** Where chat uploads and files handlers write are kept. */
  attachments: MemoryAttachmentStore;
  /** Resolves once the log has stopped growing. */
  settled(): Promise<void>;
  /**
   * Starts every process manager trigger still waiting out its debounce, and
   * resolves once the log has stopped growing.
   */
  flushDebounced(): Promise<void>;
  /** Listens on a loopback port, so a browser or a client can reach the app over HTTP. */
  serve(): Promise<ServedApp>;
  stop(): Promise<void>;
}

export interface ServedApp {
  url: string;
  close(): Promise<void>;
}

const ORIGIN = "test";
const QUIET_TICKS = 5;
const IDLE_MS = 10_000;
provideAsyncContext(new AsyncLocalStorage());

const MAX_TICKS = 1_000;
const STELIS_URL = "http://stelis.test";

/**
 * A project's handlers, process managers and bots on an in-memory log, with no server,
 * database or processes, so a test drives it with commands and reads the events:
 *
 * ```ts
 * const app = await testApp(config, { steps: () => ({ parts }) });
 * const { result } = await app.send(OpenReview.create({ repo, mode: "working", refs: {} }));
 * await app.send(LoadDiff.create(result as { reviewId: string }));
 * expect(await app.getState(reviews)).toMatchObject({ ... });
 * ```
 */
export async function testApp(
  config: StelisConfig,
  options: TestAppOptions = {},
): Promise<TestApp> {
  const {
    config: resolved,
    events: projectEvents,
    commands: projectCommands,
    queries: projectQueries,
  } = resolveConfig(config, "config.ts");
  const events = new Map([
    ...buildEventRegistry(stelisEvents),
    ...projectEvents,
  ]);
  const commands = new Map([
    ...buildCommandRegistry(stelisCommands),
    ...projectCommands,
  ]);
  const queryRegistry = new Map([
    ...buildQueryRegistry(stelisQueries),
    ...projectQueries,
  ]);
  const log = new EventLog({
    store: new MemoryStore(),
    registry: events,
    commands,
  });
  const entries: Envelope[] = [];
  const started: (() => void | Promise<void>)[] = [];
  started.push(log.subscribe((entry) => entries.push(entry)));
  for (const { streamId, ...event } of resolved.seedData) {
    await log.append(event, { origin: "seedData", streamId });
  }
  const seeds = new Map<
    Projection<unknown>,
    { state: unknown; from: number }
  >();
  const logGetState = createLogGetState(log, resolved.cacheProjections);
  const getState = ((
    source: Projection<unknown>,
    options?: GetStateOptions,
  ) => {
    const seed = seeds.get(source);
    if (seed === undefined) {
      return logGetState(source, options);
    }
    return logGetState(
      {
        ...source,
        initial: () => structuredClone(seed.state),
        reduce: (state, event) =>
          event.position > seed.from ? source.reduce(state, event) : state,
      },
      options,
    );
  }) as GetState;

  const runBoard = new RunBoard({ log });
  await runBoard.start();
  started.push(() => runBoard.stop());
  const runService = new RunService({
    log,
    runBoard,
    isCommandRunning: (commandId): boolean => router.isRunning(commandId),
  });

  const attachments = new MemoryAttachmentStore(resolved.uploads);
  const attachmentUrls = new AttachmentUrls(attachments);
  const claude = resolved.agents?.claude;
  const botRegistry = new BotRegistry({
    log,
    templates: resolved.botTemplates,
    pluginTools: pluginTools(resolved.plugins),
    botTriggers: botTriggerCatalogue(resolved),
    ...(claude === undefined ? {} : { agents: { claude } }),
    directoryExists: (path) =>
      statSync(path, { throwIfNoEntry: false })?.isDirectory() === true,
  });
  await botRegistry.start();
  started.push(() => botRegistry.stop());
  const chatBoard = new ChannelBoard({ log });
  await chatBoard.start();
  started.push(() => chatBoard.stop());

  const sessions = new FakeProcessHost(() => undefined);
  const play = (process: FakeProcess, { vars }: ProcessSpec) => {
    const runId = vars["STELIS_RUN_ID"]!;
    const running = botHost.session(runId);
    const bot = options.bots?.[running?.bot ?? ""];
    if (running === undefined || bot === undefined) {
      return;
    }
    const session: FakeBotSession = {
      runId,
      bot: running.bot,
      channelId: running.channelId,
      prompt: botHost.prompt(runId) ?? "",
      messages: botHost
        .startedWith(runId)
        .map((message) => attachmentUrls.forBot(message)),
      tool: (tool, input) =>
        chats.runTool(
          runId,
          toolName(tool),
          input,
          AbortSignal.timeout(10_000),
        ),
      say: (content, { done } = {}) => chats.reply(runId, content, done),
      sendMessage: (channelId, content, { done } = {}) =>
        chats.sendMessage(runId, channelId, content, done),
      getMessages: (channelId, size = 10) =>
        chats.getMessages(runId, channelId, { size }),
      listChannels: () => chats.listChannels(runId),
      joinChannel: (channelId, notify) =>
        chats.joinChannel(runId, channelId, notify),
      leaveChannel: (channelId) => chats.leaveChannel(runId, channelId),
      thread: (name, input) =>
        chats.runThreadTool(runId, name, input, AbortSignal.timeout(10_000)),
      trigger: (name, input = {}) =>
        chats.runTriggerTool(runId, name, input, AbortSignal.timeout(10_000)),
    };
    void Promise.resolve()
      .then(() => bot(session))
      .then(
        () => process.exit(0),
        (err: unknown) => {
          process.write(reason(err));
          process.exit(1);
        },
      );
  };
  const processes: ProcessHost = {
    spawn: (spec) => {
      const handle = sessions.spawn(spec);
      play(sessions.processes.at(-1)!, spec);
      return handle;
    },
  };
  const botHost = new BotSessionHost({
    attachmentUrls,
    processes,
    ...(claude === undefined ? {} : { agents: { claude } }),
    folderMcp: readFolderMcp,
    bots: botRegistry,
    channels: chatBoard,
    runBoard,
    sessionLog: {
      started: async ({ runId, tags }, lineage) => {
        await log.append(
          RunStarted.create({
            runId,
            runType: BOT_SESSION_RUN_TYPE,
            tags: { ...tags },
          }),
          { ...lineage, runId },
        );
      },
      succeeded: async (runId, data) => {
        await runService.succeed(runId, data);
      },
      failed: async (runId, data) => {
        await runService.fail(runId, data);
      },
    },
    killTimeoutMs: 0,
  });
  const launcher = new SessionLauncher({
    log,
    tools: resolved.mcp.tools.map(({ name }) => name),
    runs: runBoard,
    appPath: options.appPath,
    ...(claude === undefined ? {} : { claude }),
    folderMcp: readFolderMcp,
    titles: options.titles,
    titleInterval: options.titles?.interval,
  });
  started.push(() => launcher.stop());
  launcher.serveAt(STELIS_URL);
  const steps = new ScriptedSteps(log, runBoard, runService, options);
  const pluginSettings = new PluginSettings(resolved.plugins, log);
  const pluginOptions = new PluginOptions(
    resolved.plugins,
    getState,
    {
      bots: async () =>
        botRegistry.all().map((bot) => ({ value: bot.id, label: bot.name })),
    },
    resolved.fieldOptions,
  );
  const handlers = [
    ...resolved.handlers,
    ...channelHandlers.filter((def) => !resolved.handlers.includes(def)),
    ...chatQueryHandlers((): ChatService => chats),
    ...runHandlers({
      runs: runService,
      reactions: (): ReactionRouter => router,
    }),
    ...pluginHandlers(pluginSettings, pluginOptions),
    registryHandler({ events, commands, queries: queryRegistry }),
    listWorkflowsHandler(resolved.workflows),
  ];
  const host: StelisHost = { sessions: launcher };
  const router = new ReactionRouter({
    attachments,
    getState,
    log,
    processManagers: resolved.processManagers,
    handlers,
    host,
    executor: steps,
    runs: runService,
  });
  const readModels = new ReadModels({
    log,
    readModels: resolved.readModels,
    open: (def, name) => {
      if (!isSqliteReadModel(def)) {
        throw new TypeError(
          `Read model "${name}" is a ${def.database} read model; testApp runs SQLite read models only.`,
        );
      }
      return new SqliteReadModelDatabase(new NodeSqlite(":memory:"));
    },
  });
  started.push(() => readModels.stop());
  await readModels.start();
  const queries = new Queries({
    queries: queryRegistry,
    handlers,
    getState,
    readModel: (def) => readModels.read(def),
  });
  const chats = new ChatService({
    attachments,
    attachmentUrls,
    log,
    board: chatBoard,
    bots: botRegistry,
    sessions: botHost,
    runBoard,
    router,
    queries,
    sessionFinishedDelayMs: 0,
  });
  host.chats = chats;

  await router.start();
  started.push(() => router.stop());
  await botHost.start(STELIS_URL);
  started.push(() => botHost.stop());
  await chats.start();
  started.push(() => chats.stop());
  const triggers = new BotTriggerWatcher({
    log,
    events: (bot) => botRegistry.triggerEvents(bot),
  });
  await triggers.start();
  started.push(() => triggers.stop());

  const read = async () => {
    const out: Envelope[] = [];
    for await (const entry of log.read({ kinds: ["event", "command"] })) {
      out.push(entry);
    }
    return out;
  };

  const settled = async () => {
    let count = -1;
    let quiet = 0;
    for (
      let attempt = 0;
      attempt < MAX_TICKS && quiet < QUIET_TICKS;
      attempt++
    ) {
      await tick();
      const now = (await read()).length;
      quiet = now === count ? quiet + 1 : 0;
      count = now;
    }
  };

  return {
    async send(command, { runId } = {}) {
      const [envelope] = await log.append(command, { origin: ORIGIN, runId });
      if (!router.handles(command.type)) {
        return { command: envelope!, status: "pending", caused: [] };
      }
      return await router.awaitCommand(envelope!, AbortSignal.timeout(10_000));
    },
    async append(command, { runId } = {}) {
      const [envelope] = await log.append(command, { origin: ORIGIN, runId });
      return { command: envelope!, handled: router.handles(command.type) };
    },
    async endTurn(runId, message) {
      await launcher.endTurn(runId, { last_assistant_message: message });
    },
    async idle(commandId) {
      const command = entries.find((entry) => entry.id === commandId);
      if (command === undefined || !router.handles(command.type)) {
        return;
      }
      const done = new AbortController();
      const signal = AbortSignal.any([
        done.signal,
        AbortSignal.timeout(IDLE_MS),
      ]);
      const queuedOrEndingOnEntry = async () => {
        while (
          !signal.aborted &&
          !router
            .inFlight()
            .some(
              (instance) =>
                instance.commandId === commandId &&
                (instance.status === "queued" ||
                  steps.endingOnEntry.has(commandId)),
            )
        ) {
          await tick();
        }
      };
      try {
        await Promise.race([
          router.awaitCommand(command, signal),
          queuedOrEndingOnEntry(),
        ]);
      } finally {
        done.abort();
      }
    },
    async query(pending) {
      await readModels.settled();
      return await queries.query(pending, AbortSignal.timeout(10_000));
    },
    async emit(event) {
      const [envelope] = await log.append(event, { origin: ORIGIN });
      return envelope!;
    },
    async remember(history) {
      await router.adopt(async () => {
        let through = 0;
        for (const event of history) {
          const [envelope] = await log.append(event, { origin: ORIGIN });
          through = envelope!.position;
        }
        return through;
      });
    },
    events: read,
    log: entries,
    subscribe: (listener) => log.subscribe(listener),
    seed(projection, state) {
      seeds.set(projection as Projection<unknown>, {
        state,
        from: entries.at(-1)?.position ?? 0,
      });
    },
    state(projection) {
      const seed = seeds.get(projection as Projection<unknown>);
      const types = typeNames(projection.types);
      const kinds = kindsOf(projection.types);
      return entries
        .filter(
          (entry) =>
            kinds.includes(entry.kind) &&
            (types === undefined || types.includes(entry.type)),
        )
        .filter((entry) => seed === undefined || entry.position > seed.from)
        .reduce(
          (acc, entry) => projection.reduce(acc, entry),
          seed === undefined
            ? projection.initial()
            : structuredClone(seed.state as never),
        );
    },
    getState,
    sessions,
    sweepSessions: () => botHost.sweep(),
    attachments,
    settled,
    async flushDebounced() {
      do {
        await settled();
      } while (router.flushDebounced());
    },
    async serve() {
      const server = createStelisServer({
        pluginSettings,
        log,
        snapshots: await buildSnapshots(log, resolved.ui),
        roleSnapshots: await buildRoleSnapshots(
          log,
          resolved.ui,
          resolved.roles,
        ),
        access: { roles: resolved.roles },
        ...(resolved.api.kind === "local" && { origins: resolved.api.origins }),
        queries,
        reactions: router,
        runService,
        chats,
        launcher,
        uploads: resolved.uploads,
      });
      const port = await server.listen();
      const close = () => server.close();
      started.push(close);
      return {
        url: `http://localhost:${port}`,
        async close() {
          started.splice(started.indexOf(close), 1);
          await close();
        },
      };
    },
    async stop() {
      while (started.length > 0) {
        await started.pop()!();
      }
    },
  };
}

interface Scripted {
  output?: string;
  cancelled?: string;
}

class ScriptedSteps implements StepExecutor {
  readonly log: EventLog;
  readonly board: RunBoard;
  readonly service: RunService;
  readonly options: TestAppOptions;
  readonly endingOnEntry = new Set<string>();
  readonly #alive = new Map<string, Lineage>();
  #counter = 0;

  constructor(
    log: EventLog,
    board: RunBoard,
    service: RunService,
    options: TestAppOptions,
  ) {
    this.log = log;
    this.board = board;
    this.service = service;
    this.options = options;
  }

  async run(
    step: StepRun,
    options: StepRunOptions = {},
  ): Promise<StepExecution> {
    const runId = `step-${++this.#counter}`;
    if (step.endOn !== undefined) {
      this.endingOnEntry.add(step.commandId);
    }
    let kept = false;
    try {
      const command =
        typeof step.command === "function"
          ? await step.command({ runId })
          : step.command;
      const tags =
        typeof step.tags === "function"
          ? await step.tags({ runId })
          : step.tags;
      await this.log.append(
        RunStarted.create({
          runId,
          runType: STEP_RUN_TYPE,
          tags: {
            ...tags,
            commandId: step.commandId,
            handler: step.handler,
            command,
            cwd: step.cwd,
          },
        }),
        { ...step.lineage, runId },
      );
      this.#alive.set(runId, step.lineage);
      options.onStarted?.(runId);
      while (this.board.get(runId) === undefined) {
        await tick();
      }
      const scripted: Scripted = {};
      const completed = this.#complete(
        {
          runId,
          commandId: step.commandId,
          handler: step.handler,
          command,
          tags: tags ?? {},
          cwd: step.cwd,
        },
        step,
        scripted,
      );
      const outcome = await Promise.race([
        this.service.waitForOutcome(runId, { signal: options.signal }),
        completed.then(() =>
          this.service.waitForOutcome(runId, { signal: options.signal }),
        ),
      ]).catch(async (err: unknown) => {
        if (!options.signal?.aborted) {
          throw err;
        }
        scripted.cancelled = "The handler stopped before the step finished.";
        await this.#fail(runId, scripted.cancelled);
        return undefined;
      });
      if (scripted.cancelled !== undefined) {
        throw new StepCancelled(runId, { reason: scripted.cancelled });
      }
      if (outcome === undefined || outcome.status === "timeout") {
        throw new Error(`Step ${runId} timed out.`);
      }
      if (step.keepAlive === true && outcome.status === "succeeded") {
        kept = true;
      }
      return { runId, outcome, output: scripted.output };
    } finally {
      if (!kept) {
        this.#alive.delete(runId);
      }
      this.endingOnEntry.delete(step.commandId);
    }
  }

  async kill(runId: string): Promise<void> {
    const lineage = this.#alive.get(runId);
    if (lineage === undefined) {
      return;
    }
    this.#alive.delete(runId);
    await this.log.append(StepExited.create({ runId, exitCode: 143 }), {
      ...lineage,
      runId,
    });
    await this.#fail(
      runId,
      "The step exited with code 143 without reporting an outcome.",
    );
  }

  async #complete(
    step: TestStep,
    spec: StepRun,
    scripted: Scripted,
  ): Promise<void> {
    try {
      const script = this.options.steps;
      if (!script) {
        throw new Error("testApp was given no `steps` to run.");
      }
      const data = await script(step);
      const exitCode =
        typeof data["exitCode"] === "number" ? data["exitCode"] : 0;
      scripted.output =
        typeof data["output"] === "string" ? data["output"] : "";
      if (spec.endOn !== undefined || exitCode !== 0) {
        await this.service.fail(step.runId, { exitCode });
      } else {
        await this.service.succeed(step.runId, { exitCode });
      }
    } catch (err) {
      if (err instanceof RunAlreadyTerminal) {
        return;
      }
      scripted.cancelled = reason(err);
      await this.#fail(step.runId, scripted.cancelled);
    }
  }

  async #fail(runId: string, why: string): Promise<void> {
    await this.service
      .fail(runId, { reason: why })
      .catch((failure: unknown) => {
        if (!(failure instanceof RunAlreadyTerminal)) {
          throw failure;
        }
      });
  }
}
