// `stelis start`: the whole declared system in one process. Composes the pieces
// each in the order the next one needs, prints what a human has to know, and
// takes it all down again on a signal.

import { Pool } from "pg";
import type { z } from "zod";
import { AttachmentStore } from "../bots/attachment-store.js";
import { assertSingleStelisCopy, loadConfig, ConfigError } from "../config/config.js";
import { EventLog } from "../event-store/event-log.js";
import { unmanagedSecrets } from "../event-store/secret-ref.js";
import { EventStore } from "../event-store/event-store.js";
import { buildEventRegistry, type EventRegistry } from "../event-store/event.js";
import { buildCommandRegistry, type CommandRegistry } from "../event-store/command.js";
import { TaskLogRecorder } from "../logs/task-log-recorder.js";
import { TaskLogStore } from "../logs/task-log-store.js";
import { PtyError } from "../runs/pty-terminal.js";
import { stepOrigin, WorkflowStepHost } from "../runs/workflow-step-host.js";
import { WorkflowRouter } from "../tasks/workflow-router.js";
import type { HandlerDef, WorkflowDef } from "../tasks/workflow.js";
import { buildTaskRegistry, installRuntime, uninstallRuntime } from "../tasks/runtime.js";
import { createStelisServer } from "../server/server.js";
import { combineTerminals } from "../server/terminal-mux.js";
import {
  stelisCommands,
  stelisEvents,
  Started,
  TaskClaimed,
  TaskDispatched,
  TaskFailed,
  TaskSucceeded,
} from "../stelisEvents.js";
import { WORKFLOW_STEP_TASK_TYPE } from "../stelisTasks.js";
import { TaskBoard } from "../tasks/task-board.js";
import { TaskService } from "../tasks/task-service.js";
import { UiHost, type ServedUi } from "../ui-host/ui-host.js";
import { BOT_SESSION_TASK_TYPE } from "../stelisTasks.js";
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

// A started system and the one call that takes it down.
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
  // Every failure from here on has to undo what already came up, or a partial
  // boot leaves the pool (and possibly the port) held by a process that then
  // exits reporting something unrelated.
  // Popped rather than iterated, so shutdown is safe to re-enter: a second
  // interrupt arriving mid-teardown must not close everything twice.
  const started: (() => void | Promise<void>)[] = [async () => await pool.end()];
  const unwind = async () => {
    while (started.length > 0) {
      const undo = started.pop()!;
      try {
        await undo();
      } catch (err) {
        // Everything still on the stack, the pool above all, has to come down
        // regardless, so a failing step does not stop the unwind. It does not
        // pass silently either: on the boot-failure path it would otherwise
        // replace the error that caused the shutdown.
        warn(`Shutdown step failed: ${reason(err)}`);
      }
    }
  };

  try {
    const store = new EventStore(pool);
    await ensureSchemaOrExplain(store, config.db);

    const taskLogs = new TaskLogStore(pool);
    await ensureSchemaOrExplain(taskLogs, config.db);
    const taskLogRecorder = new TaskLogRecorder({ store: taskLogs, warn });
    // Pushed before the hosts that write through it, so the unwind flushes what
    // a run wrote on its way down, and before the pool it writes through is closed.
    started.push(async () => await taskLogRecorder.close());

    // The append registry is the project's events *plus* Stelis's own: an append
    // resolves its type here and throws on a miss, and every task lifecycle
    // transition is an `stelis.*` event. Merged as registries, keyed by event
    // name: merging the source records instead would let a project's `events`
    // key shadow a system definition, since those keys are arbitrary while the
    // `stelis.` prefix a system event's *name* carries is closed to projects.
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

    const taskBoard = new TaskBoard({ log, warn });
    await taskBoard.start();
    started.push(() => taskBoard.stop());

    // The registry the runtime resolves a dispatch through, which must include
    // the workflow-step and bot-session system tasks.
    const taskRegistry = buildTaskRegistry(config.tasks);
    installRuntime({ log, registry: taskRegistry });
    started.push(() => uninstallRuntime());

    // A workflow step's `result` schema, for as long as its run is open.
    const stepSchemas = new Map<string, z.ZodObject>();
    const taskService = new TaskService({
      log,
      taskBoard,
      taskRegistry,
      successSchemaOf: (taskId) => stepSchemas.get(taskId),
    });

    // Each `execute` step is a whole run recorded from here: either the exit code
    // or the process's own `stelis success` is the outcome.
    const stepHost = new WorkflowStepHost({
      projectRoot: cwd,
      taskBoard,
      schemas: stepSchemas,
      stepLog: {
        dispatched: async ({ taskId, input }, lineage) => {
          await log.append(
            TaskDispatched.create({
              taskId,
              taskType: WORKFLOW_STEP_TASK_TYPE,
              input: { ...input },
            }),
            {
              origin: lineage.origin,
              taskId,
              causationId: lineage.causationId,
              correlationId: lineage.correlationId,
              workflowId: lineage.workflowId,
            },
          );
        },
        claimed: async (taskId, lineage) => {
          await log.append(TaskClaimed.create({ taskId }), {
            origin: stepOrigin(taskId),
            taskId,
            correlationId: lineage.correlationId,
            workflowId: lineage.workflowId,
          });
        },
        succeeded: async (taskId, data) => {
          await taskService.succeed(taskId, data);
        },
        failed: async (taskId, data) => {
          await taskService.fail(taskId, data);
        },
      },
      waitForOutcome: (taskId, options) => taskService.waitForOutcome(taskId, options),
      recordOutput: (taskId, chunk) => taskLogRecorder.record(taskId, chunk),
      warn,
    });

    const attachments = new AttachmentStore(cwd, config.uploads);
    // Assigned below: the router is composed before the service its built-in
    // handler delivers to.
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
      tasks: config.tasks,
      warn,
    });

    // Chats are a fold like the task board, rebuilt at boot; the session host
    // and the service only react to what lands after that.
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

    // Each message to an idle chat is a whole run recorded from here: the
    // message dispatches, the spawn claims, and the exit code is the outcome.
    const botHost = new BotSessionHost({
      attachments,
      projectRoot: cwd,
      bots: config.bots,
      botRegistry,
      chats: chatBoard,
      taskBoard,
      sessionLog: {
        dispatched: async ({ taskId, input }, lineage) => {
          await log.append(
            TaskDispatched.create({ taskId, taskType: BOT_SESSION_TASK_TYPE, input: { ...input } }),
            {
              origin: lineage.origin,
              taskId,
              causationId: lineage.causationId,
              correlationId: lineage.correlationId,
            },
          );
        },
        claimed: async (taskId, lineage) => {
          await log.append(TaskClaimed.create({ taskId }), {
            origin: lineage.origin,
            taskId,
            correlationId: lineage.correlationId,
          });
        },
        succeeded: async (taskId, data) => {
          await taskService.succeed(taskId, data);
        },
        failed: async (taskId, data) => {
          await taskService.fail(taskId, data);
        },
      },
      recordOutput: (taskId, chunk) => taskLogRecorder.record(taskId, chunk),
      warn,
    });

    const chats = new ChatService({
      attachments,
      log,
      board: chatBoard,
      bots: config.bots,
      botRegistry,
      sessions: botHost,
      taskBoard,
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
      taskService,
      sessions: combineTerminals([stepHost, botHost]),
      reopens: {
        reopen: (taskId) =>
          taskBoard.get(taskId)?.taskType === BOT_SESSION_TASK_TYPE
            ? botHost.reopen(taskId)
            : stepHost.reopen(taskId),
      },
      taskLogs,
      taskTypes: Object.keys(config.tasks),
      chats: hasBots ? chats : undefined,
      warn,
    });
    const port = await listenOrExplain(server, config.port);
    started.push(async () => await server.close());

    // The host before the router that hands it steps, so a live trigger never
    // races an unstarted host; unwound the other way round.
    if (config.workflows.length > 0) {
      await ptyHostOrExplain(() => stepHost.start(`http://localhost:${port}`));
      started.push(async () => await stepHost.stop());
    } else {
      // Only the spawning side needs the workflows and their PTY; a stranded step
      // is closed either way, since nothing but this host works one.
      await stepHost.sweep();
    }
    // Handlers run no steps, so they need the router alone. Boot replay: a
    // handler's continuation is not in the log, so anything in flight when the
    // last process died is marked abandoned here.
    if (config.workflows.length > 0 || handlers.length > 0) {
      await workflowRouter.start();
      started.push(() => workflowRouter.stop());
    }

    // Start the host before the service can hand it messages.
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

    // The config-declared UIs start here, after the API is up and before the
    // summary that lists their URLs. Pushed last, so the unwind takes them down
    // before the log and server they talk to.
    const uiHost = new UiHost({
      uis: config.ui,
      projectRoot: cwd,
      stelisUrl: `http://localhost:${port}`,
      warn,
    });
    const uis = await uiHost.start();
    started.push(async () => await uiHost.stop());

    await log.append(Started.create({}), { origin: "stelis" });

    printSummary(port, uis, taskBoard, config);

    return { port, stop: unwind };
  } catch (err) {
    await unwind();
    throw err;
  }
}

// Warnings from the fold, the router and the server: diagnostics a human running
// the process should see, but which are nobody's failure to handle.
function warn(message: string): void {
  console.warn(message);
}

async function loadConfigOrExplain(cwd: string) {
  try {
    // Before the import below, which is where a mismatched copy would come in.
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

// A PtyError's message is already written for a human, the missing node-pty
// above all, and the unwind in `start` takes down what already came up.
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

// `pg` reports an unreachable server as the socket error it saw, and a DNS miss
// looks the same to a user: nothing is listening where the config points.
function isConnectionRefused(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  return code === "ECONNREFUSED" || code === "ENOTFOUND" || code === "EHOSTUNREACH";
}

// The connection URL carries the password, and this string is going to a
// terminal that may be shared or pasted.
function redactUrl(db: string): string {
  try {
    const url = new URL(db);
    if (url.password) url.password = "***";
    return url.toString();
  } catch {
    return db;
  }
}

// The startup printout: where the system is, then how much work is waiting.
function printSummary(
  port: number,
  uis: readonly ServedUi[],
  taskBoard: TaskBoard,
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
  console.log("");

  const pending = taskBoard.query().filter((task) => task.status === "pending");
  console.log(`pending tasks: ${pending.length}   (\`stelis tasks --status pending\`)`);
}
