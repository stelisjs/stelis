import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { hostname } from "node:os";
import { uuidv7 } from "uuidv7";
import { FileAttachmentStore } from "../adapters/fs/attachment-store.js";
import { AttachmentUrls } from "../core/bots/services/attachment-urls.js";
import type { ResolvedStelisConfig } from "../core/config/services/config.js";
import { Queries } from "../core/eventsourcing/services/queries.js";
import { registryHandler } from "../core/eventsourcing/handlers/registry-handler.js";
import { PtyProcessHost } from "../adapters/pty/pty-process-host.js";
import { ReactionRouter, type CommandInstance } from "../core/runs/services/reaction-router.js";
import { provideAsyncContext } from "../core/eventsourcing/services/send-scope.js";
import { createStelisServer, packageVersion, type Mount } from "../adapters/http/app.js";
import {
  createStelisMcpEndpoint,
  type StelisMcpEndpointOptions,
} from "../adapters/mcp/endpoint.js";
import {
  combineTerminals,
  watchKeys,
  type SessionReopens,
  type SessionTerminals,
} from "../core/runs/services/terminals.js";
import { RunStarted, TerminalKeyPressed, Started } from "../core/system/events/stelis-events.js";
import { BOT_SESSION_RUN_TYPE } from "../core/system/definitions/stelis-runs.js";
import type { ServedUi } from "../adapters/http/ui-host.js";
import { BotSessionHost } from "../core/bots/services/bot-session-host.js";
import { ChatBoard } from "../core/bots/services/chat-board.js";
import { ChatService } from "../core/bots/services/chat-service.js";
import {
  sendChatMessageHandler,
  sendBotReplyHandler,
} from "../core/bots/handlers/send-chat-message.js";
import { chatHandlers } from "../core/bots/handlers/chat-handlers.js";
import { runHandlers } from "../core/runs/handlers/run-handlers.js";
import { pluginHandlers } from "../core/plugins/handlers/plugin-handlers.js";
import { DynamicBotRegistry } from "../core/bots/services/dynamic-bot-registry.js";
import { buildRoleSnapshots, buildSnapshots } from "../core/eventsourcing/services/snapshots.js";
import { logClaims, type MachineIdentity } from "../core/runs/services/command-claims.js";
import { Machines } from "../core/runs/services/machines.js";
import { ROLES, type Role } from "../core/runs/definitions/reaction.js";
import { reason } from "../shared/reason.js";
import { PluginOptions } from "../core/plugins/services/plugin-options.js";
import { openBase } from "./base.js";
import { announceMachine, machineSide } from "./machine.js";
import { machinePlaceholders, noSteps, startUis, webTerminals } from "./web.js";

export { ConfigError, loadConfig } from "./config.js";
export { PostgresUnreachable } from "../adapters/postgres/sql.js";
export { UnreadableLog } from "../core/eventsourcing/errors/event-errors.js";
export { LogInUse } from "./log-in-use.js";

provideAsyncContext(new AsyncLocalStorage());

export interface StartOptions {
  roles?: readonly Role[];
  name?: string;
  port?: number;
  onLost?(): void;
}

export interface RunningStelis {
  port: number;
  uis: readonly ServedUi[];
  config: ResolvedStelisConfig;
  roles: readonly Role[];
  machine?: string;
  stop(): Promise<void>;
}

export function mcpMount(
  options: Omit<StelisMcpEndpointOptions, "version"> & { version?: string },
): Mount {
  return { path: "/mcp", ...createStelisMcpEndpoint({ version: packageVersion(), ...options }) };
}

export async function start(
  cwd = process.cwd(),
  signal?: AbortSignal,
  options: StartOptions = {},
): Promise<RunningStelis> {
  const roles: ReadonlySet<Role> = new Set(options.roles ?? ROLES);
  const split = roles.size < ROLES.length;
  const base = await openBase(cwd, { split });
  const { config, log, getState, runBoard, runService, runLogs, runLogRecorder, warn } = base;

  try {
    const identity: MachineIdentity | undefined =
      split && roles.has("machine")
        ? { machineId: uuidv7(), machine: options.name ?? hostname() }
        : undefined;
    const machine = roles.has("machine") ? machineSide(base, identity) : undefined;

    const pluginOptions = new PluginOptions(config.plugins, getState, {
      bots: async () => botRegistry.all().map((bot) => ({ value: bot.id, label: bot.name })),
    });
    const attachments = new FileAttachmentStore(cwd, config.uploads);
    const attachmentUrls = new AttachmentUrls(attachments);
    const configuresBots = config.bots.length > 0 || config.dynamicBotTemplates.length > 0;
    if (split && configuresBots) {
      warn("Bots run only in a process with both roles; this process starts none.");
    }
    const hasBots = !split && configuresBots;
    const reopens: SessionReopens = {
      reopen: (runId) => {
        if (runBoard.get(runId)?.runType === BOT_SESSION_RUN_TYPE) {
          return botHost.reopen(runId);
        }
        return machine === undefined ? "unavailable" : machine.stepHost.reopen(runId);
      },
    };
    const machines = split
      ? new Machines({
          log,
          signals: base.signals!,
          commands: (): CommandInstance[] => reactions.inFlight(),
          runs: {
            all: () => runService.list(),
            fail: (runId, data) => runService.fail(runId, data),
          },
          warn,
        })
      : undefined;
    const handlers = [
      ...config.handlers,
      ...(machine?.handlers ?? machinePlaceholders()),
      ...(hasBots
        ? [
            sendChatMessageHandler((): ChatService => chats, warn),
            sendBotReplyHandler((): ChatService => chats),
          ]
        : []),
      ...chatHandlers(
        (): ChatService => chats,
        () => `http://localhost:${port}`,
      ),
      ...runHandlers({
        runs: runService,
        runLogs,
        reopens,
        reactions: (): ReactionRouter => reactions,
        machines,
      }),
      ...pluginHandlers(base.pluginSettings, pluginOptions, warn),
      registryHandler({ events: base.events, commands: base.commands, queries: base.queries }),
    ];

    const reactions = new ReactionRouter({
      attachments,
      log,
      processManagers: config.processManagers,
      handlers,
      getState,
      executor: machine?.stepHost ?? noSteps,
      runs: runService,
      recordOutput: (runId, chunk) => runLogRecorder.record(runId, chunk),
      roles,
      ...(identity === undefined ? {} : { claims: logClaims(log, identity) }),
      warn,
    });
    base.reactions = reactions;

    const queries = new Queries({ queries: base.queries, handlers, getState, warn });

    const botRegistry = new DynamicBotRegistry({
      log,
      bots: config.bots,
      templates: config.dynamicBotTemplates,
      warn,
    });
    await botRegistry.start();
    base.defer(() => botRegistry.stop());
    const chatBoard = new ChatBoard({ log, warn });
    await chatBoard.start(signal);
    base.defer(() => chatBoard.stop());

    if (!split) {
      await attachments.sweep(chatBoard.all());
    }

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

    if (machines !== undefined) {
      await machines.start();
      base.defer(() => machines.stop());
    }
    const local = machine === undefined ? undefined : combineTerminals([machine.stepHost, botHost]);
    const shown: SessionTerminals | undefined =
      roles.has("web") && machines !== undefined ? webTerminals(base, machines) : local;

    const snapshots = await buildSnapshots(log, config.ui);
    const roleSnapshots = await buildRoleSnapshots(log, config.ui, config.roles);
    const token = process.env.STELIS_TOKEN || randomBytes(32).toString("hex");

    const server = createStelisServer(
      {
        pluginSettings: base.pluginSettings,
        log,
        snapshots,
        roleSnapshots,
        access: { roles: config.roles, roleOf: config.roleOf, token },
        queries,
        reactions,
        runService,
        sessions:
          shown === undefined
            ? undefined
            : watchKeys(shown, (runId, key) => {
                log
                  .append(TerminalKeyPressed.create({ runId, key }), { origin: "api", runId })
                  .catch((err: unknown) =>
                    warn(`Recording a key pressed in run ${runId} failed: ${reason(err)}`),
                  );
              }),
        chats: hasBots ? chats : undefined,
        sessionTypes: base.sessionTypes,
        launcher: machine?.launcher,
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
    const port = await server.listen(options.port ?? config.port);
    const url = `http://localhost:${port}`;
    attachmentUrls.serveAt(url);
    machine?.launcher.serveAt(url);
    base.defer(async () => await server.close());

    if (machine !== undefined) {
      await machine.stepHost.start(url, token);
      base.defer(async () => await machine.stepHost.stop());
    }
    await Promise.all(config.cacheProjections.map((cached) => getState(cached)));
    await reactions.start();
    base.defer(() => reactions.stop());

    if (hasBots) {
      await botHost.start(url, token);
      base.defer(async () => await botHost.stop());
      chats.start();
      base.defer(() => chats.stop());
    } else if (!split) {
      await botHost.sweep();
    }

    if (machines !== undefined && identity !== undefined && local !== undefined) {
      await announceMachine(base, machines, identity, local, () => options.onLost?.());
    }
    if (machines !== undefined && roles.has("web")) {
      machines.watch();
    }

    const uis = roles.has("web") ? await startUis(base, url) : [];
    if (roles.has("web")) {
      await log.append(Started.create({}), { origin: "stelis" });
    }

    return {
      port,
      uis,
      config,
      roles: [...roles],
      ...(identity === undefined ? {} : { machine: identity.machine }),
      stop: base.unwind,
    };
  } catch (err) {
    await base.unwind();
    throw err;
  }
}
