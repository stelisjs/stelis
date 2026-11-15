import { Pool } from "pg";
import type { z } from "zod";
import { FileAttachmentStore } from "../adapters/fs/attachment-store.js";
import { AttachmentUrls } from "../core/bots/attachment-urls.js";
import type { ResolvedStelisConfig } from "../core/config/config.js";
import { assertSingleStelisCopy, loadConfig } from "../adapters/fs/load-config.js";
import { EventLog } from "../core/events/event-log.js";
import { createLogGetState } from "../core/events/get-state.js";
import { Queries } from "../core/events/queries.js";
import { unmanagedSecrets } from "../core/events/secret-ref.js";
import { EventStore } from "../adapters/postgres/event-store.js";
import { buildEventRegistry, type EventRegistry } from "../core/events/event.js";
import {
  buildCommandRegistry,
  buildQueryRegistry,
  type CommandRegistry,
  type QueryRegistry,
} from "../core/events/command.js";
import { RunLogRecorder } from "../core/runs/run-log-recorder.js";
import { RunLogStore } from "../adapters/postgres/run-log-store.js";
import { PtyProcessHost } from "../adapters/pty/pty-process-host.js";
import { StepHost } from "../core/runs/step-host.js";
import { ReactionRouter } from "../core/runs/reaction-router.js";
import { isQueryHandler } from "../core/runs/reaction.js";
import { createStelisServer, packageVersion, type Mount } from "../adapters/http/app.js";
import {
  createStelisMcpEndpoint,
  type StelisMcpEndpointOptions,
} from "../adapters/mcp/endpoint.js";
import { reachingPostgres } from "../adapters/postgres/sql.js";
import { combineTerminals } from "../core/runs/terminals.js";
import {
  RunStarted,
  StepExited,
  stelisCommands,
  stelisQueries,
  stelisEvents,
  Started,
} from "../core/system/stelis-events.js";
import { BOT_SESSION_RUN_TYPE, STEP_RUN_TYPE } from "../core/system/stelis-runs.js";
import { RunBoard } from "../core/runs/run-board.js";
import { RunService } from "../core/runs/run-service.js";
import { UiHost, type ServedUi } from "../adapters/http/ui-host.js";
import { BotSessionHost } from "../core/bots/bot-session-host.js";
import { ChatBoard } from "../core/bots/chat-board.js";
import { ChatService } from "../core/bots/chat-service.js";
import { sendChatMessageHandler, sendBotReplyHandler } from "../core/bots/send-chat-message.js";
import { channelHandlers } from "../core/bots/channel-handlers.js";
import { DynamicBotRegistry } from "../core/bots/dynamic-bot-registry.js";
import { TriggerDispatcher } from "../core/triggers/trigger-dispatcher.js";
import { TriggerRegistry } from "../core/triggers/trigger-registry.js";
import { seedProject } from "./seed.js";
import { reason } from "../shared/reason.js";
import { PluginOptions } from "../core/plugins/plugin-options.js";
import { PluginSettings } from "../core/plugins/plugin-settings.js";

export { ConfigError } from "../core/config/config.js";
export { loadConfig } from "../adapters/fs/load-config.js";
export { PostgresUnreachable } from "../adapters/postgres/sql.js";

export interface RunningStelis {
  port: number;
  uis: readonly ServedUi[];
  config: ResolvedStelisConfig;
  stop(): Promise<void>;
}

export function mcpMount(
  options: Omit<StelisMcpEndpointOptions, "version"> & { version?: string },
): Mount {
  return { path: "/mcp", ...createStelisMcpEndpoint({ version: packageVersion(), ...options }) };
}

export async function start(cwd = process.cwd(), signal?: AbortSignal): Promise<RunningStelis> {
  const {
    config,
    events: projectEvents,
    commands: projectCommands,
    queries: projectQueries,
  } = await loadProject(cwd);

  const pool = new Pool({ connectionString: config.db });
  const started: (() => void | Promise<void>)[] = [async () => await pool.end()];
  const unwind = async () => {
    while (started.length > 0) {
      const undo = started.pop()!;
      try {
        await undo();
      } catch (err) {
        warn(`Shutdown step failed: ${reason(err)}`);
      }
    }
  };

  try {
    const store = new EventStore(pool);
    await reachingPostgres(config.db, () => store.ensureSchema());

    const runLogs = new RunLogStore(pool);
    await reachingPostgres(config.db, () => runLogs.ensureSchema());
    const runLogRecorder = new RunLogRecorder({ store: runLogs, warn });
    started.push(async () => await runLogRecorder.close());

    const events: EventRegistry = new Map([...buildEventRegistry(stelisEvents), ...projectEvents]);
    const commands: CommandRegistry = new Map([
      ...buildCommandRegistry(stelisCommands),
      ...projectCommands,
    ]);
    const queryRegistry: QueryRegistry = new Map([
      ...buildQueryRegistry(stelisQueries),
      ...projectQueries,
    ]);
    if (config.seedData.length > 0) {
      await seedProject({
        store,
        events,
        seedData: config.seedData,
        secrets: config.secretManager,
      });
    }
    const log = new EventLog({
      store,
      registry: events,
      commands,
      secrets: config.secretManager,
    });
    const schemas = [...events.values(), ...commands.values()].map((def) => def.schema);
    for (const key of unmanagedSecrets(schemas, config.secretManager)) {
      warn(
        `Secret "${key}" is not in \`secretManager\`; a value written to its fields is refused.`,
      );
    }
    const pluginSettings = new PluginSettings(config.plugins, log);

    const runBoard = new RunBoard({ log, warn });
    await runBoard.start();
    started.push(() => runBoard.stop());

    const stepResultSchemas = new Map<string, z.ZodObject>();
    const runService = new RunService({
      log,
      runBoard,
      successSchemaOf: (runId) => stepResultSchemas.get(runId),
      isCommandRunning: (commandId): boolean => reactions.isRunning(commandId),
    });

    const stepHost = new StepHost({
      processes: new PtyProcessHost({ projectRoot: cwd, configKey: "handlers" }),
      runBoard,
      schemas: stepResultSchemas,
      stepLog: {
        started: async ({ runId, tags }, lineage) => {
          await log.append(
            RunStarted.create({
              runId,
              runType: STEP_RUN_TYPE,
              tags: { ...tags },
            }),
            {
              origin: lineage.origin,
              runId,
              causationId: lineage.causationId,
              correlationId: lineage.correlationId,
            },
          );
        },
        exited: async ({ runId, exitCode }, lineage) => {
          await log.append(StepExited.create({ runId, exitCode }), {
            origin: lineage.origin,
            runId,
            causationId: lineage.causationId,
            correlationId: lineage.correlationId,
          });
        },
        succeeded: async (runId, data) => {
          await runService.succeed(runId, data);
        },
        failed: async (runId, data) => {
          await runService.fail(runId, data);
        },
      },
      waitForOutcome: (runId, options) => runService.waitForOutcome(runId, options),
      recordOutput: (runId, chunk) => runLogRecorder.record(runId, chunk),
      warn,
    });

    const attachments = new FileAttachmentStore(cwd, config.uploads);
    const attachmentUrls = new AttachmentUrls(attachments);
    const hasBots = config.bots.length > 0 || config.dynamicBotTemplates.length > 0;
    const handlers = hasBots
      ? [
          ...config.handlers,
          sendChatMessageHandler((): ChatService => chats, warn),
          sendBotReplyHandler((): ChatService => chats),
          ...channelHandlers((): ChatService => chats, warn),
        ]
      : config.handlers;
    const reactions = new ReactionRouter({
      attachments,
      log,
      processManagers: config.processManagers,
      handlers,
      executor: stepHost,
      runs: runService,
      recordOutput: (runId, chunk) => runLogRecorder.record(runId, chunk),
      warn,
    });

    const queries = new Queries({
      queries: queryRegistry,
      handlers,
      getState: createLogGetState(log),
      warn,
    });

    const botRegistry = new DynamicBotRegistry({
      log,
      bots: config.bots,
      templates: config.dynamicBotTemplates,
      warn,
    });
    await botRegistry.start();
    started.push(() => botRegistry.stop());
    const chatBoard = new ChatBoard({ log, warn });
    await chatBoard.start(signal);
    started.push(() => chatBoard.stop());

    await attachments.sweep(chatBoard.all());

    const botHost = new BotSessionHost({
      attachmentUrls,
      processes: new PtyProcessHost({ projectRoot: cwd, configKey: "bots" }),
      bots: config.bots,
      botRegistry,
      chats: chatBoard,
      runBoard,
      sessionLog: {
        started: async ({ runId, tags }, lineage) => {
          await log.append(
            RunStarted.create({ runId, runType: BOT_SESSION_RUN_TYPE, tags: { ...tags } }),
            {
              origin: lineage.origin,
              runId,
              causationId: lineage.causationId,
              correlationId: lineage.correlationId,
            },
          );
        },
        succeeded: async (runId, data) => {
          await runService.succeed(runId, data);
        },
        failed: async (runId, data) => {
          await runService.fail(runId, data);
        },
      },
      recordOutput: (runId, chunk) => runLogRecorder.record(runId, chunk),
      warn,
    });

    const chats = new ChatService({
      attachments,
      attachmentUrls,
      log,
      board: chatBoard,
      bots: config.bots,
      botRegistry,
      sessions: botHost,
      runBoard,
      router: reactions,
      queries,
      warn,
    });

    const triggerRegistry = new TriggerRegistry({ log, bots: botRegistry });
    await triggerRegistry.start();
    started.push(() => triggerRegistry.stop());

    const server = createStelisServer(
      {
        pluginSettings,
        pluginOptions: new PluginOptions(config.plugins, log),
        log,
        events,
        commands,
        queryRegistry,
        queries,
        triggerTemplates: config.triggerTemplates,
        triggers: triggerRegistry,
        reactions,
        runService,
        sessions: combineTerminals([stepHost, botHost]),
        reopens: {
          reopen: (runId) =>
            runBoard.get(runId)?.runType === BOT_SESSION_RUN_TYPE
              ? botHost.reopen(runId)
              : stepHost.reopen(runId),
        },
        runLogs,
        chats: hasBots ? chats : undefined,
        uploads: config.uploads,
        warn,
      },
      [
        mcpMount({
          mcp: config.mcp,
          log,
          router: reactions,
          queries,
          runService,
          chats: hasBots ? chats : undefined,
          warn,
        }),
      ],
    );
    const port = await server.listen(config.port);
    attachmentUrls.serveAt(`http://localhost:${port}`);
    started.push(async () => await server.close());

    if (config.handlers.some((def) => !isQueryHandler(def))) {
      await stepHost.start(`http://localhost:${port}`);
      started.push(async () => await stepHost.stop());
    } else {
      await stepHost.sweep();
    }
    if (Object.keys(config.processManagers).length > 0 || handlers.length > 0) {
      await reactions.start();
      started.push(() => reactions.stop());
    }

    if (hasBots) {
      await botHost.start(`http://localhost:${port}`);
      started.push(async () => await botHost.stop());
      chats.start();
      started.push(() => chats.stop());
    } else {
      await botHost.sweep();
    }

    const triggerDispatcher = new TriggerDispatcher({
      log,
      triggers: triggerRegistry,
      bots: botRegistry,
      warn,
    });
    triggerDispatcher.start();
    started.push(() => triggerDispatcher.stop());

    const uiHost = new UiHost({
      uis: config.ui,
      projectRoot: cwd,
      stelisUrl: `http://localhost:${port}`,
      warn,
    });
    const uis = await uiHost.start();
    started.push(async () => await uiHost.stop());

    await log.append(Started.create({}), { origin: "stelis" });

    return { port, uis, config, stop: unwind };
  } catch (err) {
    await unwind();
    throw err;
  }
}

function warn(message: string): void {
  console.warn(message);
}

async function loadProject(cwd: string) {
  assertSingleStelisCopy(cwd);
  return await loadConfig(cwd);
}
