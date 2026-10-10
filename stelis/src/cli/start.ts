import { Pool } from "pg";
import type { z } from "zod";
import { AttachmentStore } from "../bots/attachment-store.js";
import { assertSingleStelisCopy, loadConfig, ConfigError } from "../config/config.js";
import { EventLog } from "../event-store/event-log.js";
import { unmanagedSecrets } from "../event-store/secret-ref.js";
import { EventStore } from "../event-store/event-store.js";
import { buildEventRegistry, type EventRegistry } from "../event-store/event.js";
import { buildCommandRegistry, type CommandRegistry } from "../event-store/command.js";
import { RunLogRecorder } from "../logs/run-log-recorder.js";
import { RunLogStore } from "../logs/run-log-store.js";
import { PtyError } from "../runs/pty-terminal.js";
import { WorkflowStepHost } from "../runs/workflow-step-host.js";
import { WorkflowRouter } from "../runs/workflow-router.js";
import type { HandlerDef, WorkflowDef } from "../runs/workflow.js";
import { createStelisServer } from "../server/server.js";
import { combineTerminals } from "../server/terminal-mux.js";
import { RunStarted, stelisCommands, stelisEvents, Started } from "../stelisEvents.js";
import { BOT_SESSION_RUN_TYPE, WORKFLOW_STEP_RUN_TYPE } from "../stelisRuns.js";
import { RunBoard } from "../runs/run-board.js";
import { RunService } from "../runs/run-service.js";
import { UiHost, type ServedUi } from "../ui-host/ui-host.js";
import type { BotDef } from "../bots/bot.js";
import { BotSessionHost } from "../bots/bot-session-host.js";
import { ChatBoard } from "../bots/chat-board.js";
import { ChatService } from "../bots/chat-service.js";
import { sendChatMessageHandler, sendBotReplyHandler } from "../bots/send-chat-message.js";
import { DynamicBotRegistry } from "../bots/dynamic-bot-registry.js";
import { TriggerDispatcher } from "../triggers/trigger-dispatcher.js";
import { TriggerRegistry } from "../triggers/trigger-registry.js";
import { seedProject } from "./seed.js";
import { CliError } from "./shared.js";
import { reason } from "../client/http.js";
import { PluginOptions } from "../config/plugin-options.js";
import { PluginSettings } from "../config/plugin-settings.js";

export interface RunningStelis {
  port: number;
  stop(): Promise<void>;
}

export async function start(cwd = process.cwd(), signal?: AbortSignal): Promise<RunningStelis> {
  const {
    config,
    events: projectEvents,
    commands: projectCommands,
  } = await loadConfigOrExplain(cwd);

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
    await ensureSchemaOrExplain(store, config.db);

    const runLogs = new RunLogStore(pool);
    await ensureSchemaOrExplain(runLogs, config.db);
    const runLogRecorder = new RunLogRecorder({ store: runLogs, warn });
    started.push(async () => await runLogRecorder.close());

    const events: EventRegistry = new Map([...buildEventRegistry(stelisEvents), ...projectEvents]);
    const commands: CommandRegistry = new Map([
      ...buildCommandRegistry(stelisCommands),
      ...projectCommands,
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
    });

    const stepHost = new WorkflowStepHost({
      projectRoot: cwd,
      runBoard,
      schemas: stepResultSchemas,
      stepLog: {
        started: async ({ runId, input }, lineage) => {
          await log.append(
            RunStarted.create({
              runId,
              runType: WORKFLOW_STEP_RUN_TYPE,
              input: { ...input },
            }),
            {
              origin: lineage.origin,
              runId,
              causationId: lineage.causationId,
              correlationId: lineage.correlationId,
              workflowId: lineage.workflowId,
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
      waitForOutcome: (runId, options) => runService.waitForOutcome(runId, options),
      recordOutput: (runId, chunk) => runLogRecorder.record(runId, chunk),
      warn,
    });

    const attachments = new AttachmentStore(cwd, config.uploads);
    let chatService: ChatService | undefined;
    const hasBots = config.bots.length > 0 || config.dynamicBotTemplates.length > 0;
    const handlers = hasBots
      ? [
          ...config.handlers,
          sendChatMessageHandler(() => chatService!, warn),
          sendBotReplyHandler(() => chatService!),
        ]
      : config.handlers;
    const workflowRouter = new WorkflowRouter({
      attachments,
      log,
      workflows: config.workflows,
      handlers,
      executor: stepHost,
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
      attachments,
      projectRoot: cwd,
      bots: config.bots,
      botRegistry,
      chats: chatBoard,
      runBoard,
      sessionLog: {
        started: async ({ runId, input }, lineage) => {
          await log.append(
            RunStarted.create({ runId, runType: BOT_SESSION_RUN_TYPE, input: { ...input } }),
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
      log,
      board: chatBoard,
      bots: config.bots,
      botRegistry,
      sessions: botHost,
      runBoard,
      workflows: workflowRouter,
      warn,
    });
    chatService = chats;

    const triggerRegistry = new TriggerRegistry({ log, bots: botRegistry });
    await triggerRegistry.start();
    started.push(() => triggerRegistry.stop());

    const server = createStelisServer({
      pluginSettings,
      pluginOptions: new PluginOptions(config.plugins, log),
      log,
      events,
      commands,
      triggerTemplates: config.triggerTemplates,
      triggers: triggerRegistry,
      workflowRouter,
      emitFromUi: config.emitFromUi,
      mcp: config.mcp,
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
      warn,
    });
    const port = await listenOrExplain(server, config.port);
    attachments.serveAt(`http://localhost:${port}`);
    started.push(async () => await server.close());

    if (config.workflows.length > 0) {
      await ptyHostOrExplain(() => stepHost.start(`http://localhost:${port}`));
      started.push(async () => await stepHost.stop());
    } else {
      await stepHost.sweep();
    }
    if (config.workflows.length > 0 || handlers.length > 0) {
      await workflowRouter.start();
      started.push(() => workflowRouter.stop());
    }

    if (hasBots) {
      await ptyHostOrExplain(() => botHost.start(`http://localhost:${port}`));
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

    printSummary(port, uis, config);

    return { port, stop: unwind };
  } catch (err) {
    await unwind();
    throw err;
  }
}

function warn(message: string): void {
  console.warn(message);
}

async function loadConfigOrExplain(cwd: string) {
  try {
    assertSingleStelisCopy(cwd);
    return await loadConfig(cwd);
  } catch (err) {
    if (err instanceof ConfigError) {
      throw new CliError(err.message);
    }
    throw err;
  }
}

async function ensureSchemaOrExplain(
  store: { ensureSchema(): Promise<void> },
  db: string,
): Promise<void> {
  try {
    await store.ensureSchema();
  } catch (err) {
    if (isConnectionRefused(err)) {
      throw new CliError(
        `Cannot connect to Postgres at ${redactUrl(db)}.\n` +
          `Start it with \`docker compose up -d\`, or point \`db\` in your config elsewhere.`,
      );
    }
    throw err;
  }
}

async function listenOrExplain(
  server: { listen(port?: number): Promise<number> },
  port: number,
): Promise<number> {
  try {
    return await server.listen(port);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EADDRINUSE") {
      throw new CliError(
        `Port ${port} is already in use. Another \`stelis start\` may be running. ` +
          `Change \`port\` in your config or stop the other process.`,
      );
    }
    throw err;
  }
}

async function ptyHostOrExplain(startHost: () => Promise<void>): Promise<void> {
  try {
    await startHost();
  } catch (err) {
    if (err instanceof PtyError) {
      throw new CliError(err.message);
    }
    throw err;
  }
}

function isConnectionRefused(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  return code === "ECONNREFUSED" || code === "ENOTFOUND" || code === "EHOSTUNREACH";
}

function redactUrl(db: string): string {
  try {
    const url = new URL(db);
    if (url.password) url.password = "***";
    return url.toString();
  } catch {
    return db;
  }
}

function printSummary(
  port: number,
  uis: readonly ServedUi[],
  config: {
    workflows: readonly WorkflowDef[];
    handlers: readonly HandlerDef[];
    bots: readonly BotDef[];
    dynamicBotTemplates: readonly { name: string }[];
  },
): void {
  console.log(`stelis server    http://localhost:${port}        (api + sse firehose)`);
  for (const ui of uis) {
    console.log(`${ui.appName.padEnd(16)} http://localhost:${ui.port}`);
  }
  const sections: readonly (readonly [string, readonly string[]])[] = [
    ["workflows", config.workflows.map((def) => def.name)],
    ["handlers", config.handlers.map((def) => def.trigger.name)],
    ["bots", config.bots.map((bot) => bot.name)],
    ["bot templates", config.dynamicBotTemplates.map((template) => template.name)],
  ];
  for (const [label, values] of sections) {
    if (values.length > 0) console.log(`${label.padEnd(16)} ${values.join(", ")}`);
  }
}
