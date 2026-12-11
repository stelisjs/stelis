import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { statSync } from "node:fs";
import { hostname } from "node:os";
import { resolve } from "node:path";
import { uuidv7 } from "uuidv7";
import { FileAttachmentStore } from "../../adapters/fs/attachment-store.js";
import { AttachmentUrls } from "../../core/bots/services/attachment-urls.js";
import type { ResolvedStelisConfig } from "../../core/config/services/config.js";
import { Queries } from "../../core/eventsourcing/services/queries.js";
import { registryHandler } from "../../core/eventsourcing/handlers/registry-handler.js";
import { listWorkflowsHandler } from "../../core/workflows/definitions/workflow.js";
import { PtyProcessHost } from "../../adapters/pty/pty-process-host.js";
import {
  ReactionRouter,
  type CommandInstance,
} from "../../core/runs/services/reaction-router.js";
import { provideAsyncContext } from "../../core/eventsourcing/services/send-scope.js";
import {
  createStelisServer,
  packageVersion,
  type Mount,
} from "../../adapters/http/express/app.js";
import { tokenCheck } from "../../adapters/http/web/access.js";
import { storeRoutes } from "../../adapters/http/express/store-routes.js";
import {
  createStelisMcpEndpoint,
  type StelisMcpEndpointOptions,
} from "../../adapters/mcp/endpoint.js";
import {
  combineTerminals,
  watchKeys,
  type SessionReopens,
  type SessionTerminals,
} from "../../core/runs/services/terminals.js";
import {
  RunStarted,
  TerminalKeyPressed,
  Started,
} from "../../core/system/events/stelis-events.js";
import { BOT_SESSION_RUN_TYPE } from "../../core/system/definitions/stelis-runs.js";
import type { ServedUi } from "../../adapters/http/ui/ui-host.js";
import { BotSessionHost } from "../../core/bots/services/bot-session-host.js";
import { ChannelBoard } from "../../core/bots/services/channel-board.js";
import { ChatService } from "../../core/bots/services/chat-service.js";
import { isChatCommand } from "../../core/bots/handlers/chat-handlers.js";
import { chatQueryHandlers } from "../../core/bots/handlers/chat-queries.js";
import { runHandlers } from "../../core/runs/handlers/run-handlers.js";
import { pluginHandlers } from "../../core/plugins/handlers/plugin-handlers.js";
import { DynamicBotRegistry } from "../../core/bots/services/dynamic-bot-registry.js";
import {
  botTriggerCatalogue,
  pluginTools,
} from "../../core/config/definitions/plugin.js";
import { BotTriggerWatcher } from "../../core/bots/services/bot-trigger-watcher.js";
import {
  buildRoleSnapshots,
  buildSnapshots,
} from "../../core/eventsourcing/services/snapshots.js";
import {
  logClaims,
  type MachineIdentity,
} from "../../core/runs/services/command-claims.js";
import { Machines } from "../../core/runs/services/machines.js";
import {
  isQueryHandler,
  STARTS_RUNS,
  type StelisHost,
} from "../../core/runs/definitions/reaction.js";
import { assertEveryCommandHandled } from "../../core/config/services/config.js";
import { resolveClaudeAgent } from "../../adapters/fs/claude-agent.js";
import { readFolderMcp } from "../../adapters/fs/folder-mcp.js";
import { SessionLauncher } from "../../core/sessions/services/session-launcher.js";
import { ClaudeTranscripts } from "../../adapters/fs/claude-transcripts.js";
import { reason } from "../../shared/reason.js";
import { PluginOptions } from "../../core/plugins/services/plugin-options.js";
import { openBase } from "./base.js";
import { startReadModels } from "./read-models.js";
import { ApiBackedAttachments } from "./api-attachments.js";
import {
  announceMachine,
  assertGroupsFree,
  createStepHost,
} from "./machine.js";
import { placeProcess, type PlacementOptions } from "../../main/placement.js";
import { noSteps } from "../../main/no-steps.js";
import { servedStore } from "../../main/served-store.js";
import { startUis, webTerminals } from "./web.js";
import type { LogLocation } from "./stores.js";

export type { LogLocation } from "./stores.js";
export { ConfigError, loadConfig } from "./config.js";
export { PostgresUnreachable } from "../../adapters/postgres/sql.js";
export { ApiClientError } from "../../adapters/api-client/client.js";
export { UnreadableLog } from "../../core/eventsourcing/errors/event-errors.js";
export { LogInUse } from "./log-in-use.js";
export { GroupInUse } from "./group-in-use.js";

provideAsyncContext(new AsyncLocalStorage());

export interface StartOptions extends PlacementOptions {
  name?: string;
  port?: number;
  onLost?(): void;
}

export interface RunningStelis {
  port: number;
  log: LogLocation;
  uis: readonly ServedUi[];
  config: ResolvedStelisConfig;
  api: boolean;
  groups: readonly string[];
  split: boolean;
  hostsBots: boolean;
  machine?: string;
  stop(): Promise<void>;
}

export function mcpMount(
  options: Omit<StelisMcpEndpointOptions, "version"> & { version?: string },
): Mount {
  return {
    path: "/mcp",
    ...createStelisMcpEndpoint({ version: packageVersion(), ...options }),
  };
}

export async function start(
  cwd = process.cwd(),
  signal?: AbortSignal,
  options: StartOptions = {},
): Promise<RunningStelis> {
  const self: MachineIdentity = {
    machineId: uuidv7(),
    machine: options.name ?? hostname(),
  };
  const base = await openBase(
    cwd,
    (config) => placeProcess(config, options),
    self,
  );
  const {
    config,
    log,
    getState,
    runBoard,
    runService,
    runLogs,
    runLogRecorder,
    warn,
  } = base;
  const { api, groups, split, runsHandler, runsProcessManager } =
    base.placement;

  try {
    const stepsHere = config.handlers.some(
      (def) =>
        !isQueryHandler(def) && def[STARTS_RUNS] === true && runsHandler(def),
    );
    const identity: MachineIdentity | undefined =
      split && (!api || stepsHere || groups.length > 0) ? self : undefined;
    const stepHost = stepsHere ? createStepHost(base, identity) : undefined;
    const hostsBots = config.handlers.some(
      (def) =>
        !isQueryHandler(def) &&
        isChatCommand(def.trigger.name) &&
        runsHandler(def),
    );
    const claude =
      config.agents?.claude === undefined
        ? undefined
        : resolveClaudeAgent(config.agents.claude, cwd);
    const directoryExists = (path: string) =>
      statSync(resolve(cwd, path), { throwIfNoEntry: false })?.isDirectory() ===
      true;
    const folderMcp = (folder: string) => readFolderMcp(resolve(cwd, folder));
    const launcher = new SessionLauncher({
      log,
      tools: config.mcp.tools.map(({ name }) => name),
      runs: runBoard,
      appPath: (path) => resolve(cwd, path),
      ...(claude === undefined ? {} : { claude }),
      folderMcp,
      titles: new ClaudeTranscripts(),
    });
    base.defer(() => launcher.stop());

    const pluginOptions = new PluginOptions(
      config.plugins,
      getState,
      {
        bots: async () =>
          botRegistry.all().map((bot) => ({ value: bot.id, label: bot.name })),
      },
      config.fieldOptions,
    );
    const localFiles = new FileAttachmentStore(cwd, config.uploads);
    const attachments =
      base.files === undefined
        ? localFiles
        : new ApiBackedAttachments(localFiles, base.files);
    const attachmentUrls = new AttachmentUrls(attachments);
    const reopens: SessionReopens = {
      reopen: (runId) => {
        if (runBoard.get(runId)?.runType === BOT_SESSION_RUN_TYPE) {
          return botHost === undefined ? "unavailable" : botHost.reopen(runId);
        }
        return stepHost === undefined ? "unavailable" : stepHost.reopen(runId);
      },
    };
    const host: StelisHost = { sessions: launcher, reopens };
    const machines = split
      ? new Machines({
          log,
          signals: base.signals,
          commands: (): CommandInstance[] => reactions.inFlight(),
          runs: {
            all: () => runService.list(),
            fail: (runId, data) => runService.fail(runId, data),
          },
          ...(base.link === undefined ? {} : { link: base.link }),
          warn,
        })
      : undefined;
    const handlers = [
      ...config.handlers,
      ...chatQueryHandlers((): ChatService => chats),
      ...runHandlers({
        runs: runService,
        runLogs,
        reactions: (): ReactionRouter => reactions,
        machines,
      }),
      ...pluginHandlers(base.pluginSettings, pluginOptions, warn),
      registryHandler({
        events: base.events,
        commands: base.commands,
        queries: base.queries,
      }),
      listWorkflowsHandler(config.workflows),
    ];
    assertEveryCommandHandled(base.commands, handlers);

    const reactions = new ReactionRouter({
      attachments,
      log,
      processManagers: config.processManagers,
      handlers,
      local: new Set(handlers.filter(runsHandler)),
      localProcessManagers: new Set(
        Object.keys(config.processManagers).filter(runsProcessManager),
      ),
      api,
      host,
      getState,
      executor: stepHost ?? noSteps,
      runs: runService,
      recordOutput: (runId, chunk) => runLogRecorder.record(runId, chunk),
      ...(api || identity === undefined
        ? {}
        : { claims: logClaims(log, identity) }),
      warn,
    });
    base.reactions = reactions;

    const readModels = await startReadModels(base);
    const queries = new Queries({
      queries: base.queries,
      handlers,
      getState,
      readModel: (def) => readModels.read(def),
      warn,
    });

    const botRegistry = new DynamicBotRegistry({
      log,
      bots: config.bots,
      templates: config.dynamicBotTemplates,
      pluginTools: pluginTools(config.plugins),
      botTriggers: botTriggerCatalogue(config),
      warn,
    });
    await botRegistry.start();
    base.defer(() => botRegistry.stop());
    const chatBoard = new ChannelBoard({ log, warn });
    await chatBoard.start(signal);
    base.defer(() => chatBoard.stop());

    if (hostsBots) {
      await attachments.sweep(chatBoard.all());
    }

    const botHost = hostsBots
      ? new BotSessionHost({
          attachmentUrls,
          processes: new PtyProcessHost({
            projectRoot: cwd,
            configKey: "bots",
          }),
          bots: config.bots,
          botRegistry,
          channels: chatBoard,
          channelDefs: config.channels,
          runBoard,
          ...(claude === undefined ? {} : { agents: { claude } }),
          directoryExists,
          folderMcp,
          sessionLog: {
            started: async ({ runId, tags }, lineage) => {
              await log.append(
                RunStarted.create({
                  runId,
                  runType: BOT_SESSION_RUN_TYPE,
                  tags: { ...tags },
                  ...identity,
                }),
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
        })
      : undefined;

    const chats = new ChatService({
      attachments,
      attachmentUrls,
      log,
      board: chatBoard,
      bots: config.bots,
      channels: config.channels,
      botRegistry,
      ...(botHost === undefined ? {} : { sessions: botHost }),
      runBoard,
      router: reactions,
      queries,
      ...(claude === undefined ? {} : { agents: { claude } }),
      directoryExists,
      warn,
    });
    if (hostsBots) {
      host.chats = chats;
    }

    if (machines !== undefined) {
      await machines.start();
      base.defer(() => machines.stop());
      if (identity !== undefined) {
        const others =
          base.link === undefined ? machines.list() : await base.link.join();
        assertGroupsFree(config, others, identity, groups);
      }
    }
    const local = combineTerminals(
      [stepHost, botHost].filter((terminals) => terminals !== undefined),
    );
    const shown: SessionTerminals =
      api && machines !== undefined ? webTerminals(base, machines) : local;

    const snapshots = await buildSnapshots(log, config.ui);
    const roleSnapshots = await buildRoleSnapshots(
      log,
      config.ui,
      config.roles,
    );
    const token = process.env.STELIS_TOKEN || randomBytes(32).toString("hex");

    const server = createStelisServer(
      {
        pluginSettings: base.pluginSettings,
        log,
        snapshots,
        roleSnapshots,
        access: { roles: config.roles, token },
        ...(config.api.kind === "local" && { origins: config.api.origins }),
        queries,
        reactions,
        runService,
        sessions: watchKeys(shown, (runId, key) => {
          log
            .append(TerminalKeyPressed.create({ runId, key }), {
              origin: "api",
              runId,
            })
            .catch((err: unknown) =>
              warn(
                `Recording a key pressed in run ${runId} failed: ${reason(err)}`,
              ),
            );
        }),
        chats,
        attachments,
        ...(stepHost === undefined ? {} : { launcher }),
        uploads: config.uploads,
        ...(api
          ? {
              store: storeRoutes({
                store: servedStore(log, base.store),
                runLogs,
                signals: base.signals,
                checkToken: tokenCheck(token),
                ...(machines === undefined ? {} : { presence: machines }),
                warn,
              }),
            }
          : {}),
        warn,
      },
      [
        mcpMount({
          mcp: config.mcp,
          log,
          router: reactions,
          queries,
          runService,
          chats: hostsBots ? chats : undefined,
          warn,
        }),
      ],
    );
    const port = await server.listen(
      options.port ??
        (api && config.api.kind === "local" ? config.api.port : 0),
    );
    const url = `http://localhost:${port}`;
    attachmentUrls.serveAt(url);
    launcher.serveAt(url);
    base.defer(async () => await server.close());

    if (stepHost !== undefined) {
      await stepHost.start(url, token);
      base.defer(async () => await stepHost.stop());
    }
    await Promise.all(
      config.cacheProjections.map((cached) => getState(cached)),
    );
    await reactions.start();
    base.defer(() => reactions.stop());

    if (botHost !== undefined) {
      await botHost.start(url, token);
      base.defer(async () => await botHost.stop());
      await chats.start();
      base.defer(() => chats.stop());
      const triggers = new BotTriggerWatcher({
        log,
        events: (bot) => botRegistry.triggerEvents(bot),
        warn,
      });
      await triggers.start();
      base.defer(() => triggers.stop());
    }

    if (machines !== undefined && identity !== undefined) {
      await announceMachine(base, machines, identity, groups, local, () =>
        options.onLost?.(),
      );
    }
    if (machines !== undefined && api) {
      machines.watch();
    }

    const uis = api ? await startUis(base, url) : [];
    if (api) {
      await log.append(Started.create({}), { origin: "stelis" });
    }

    return {
      port,
      log: base.logLocation,
      uis,
      config,
      api,
      groups,
      split,
      hostsBots,
      ...(identity === undefined ? {} : { machine: identity.machine }),
      stop: base.unwind,
    };
  } catch (err) {
    await base.unwind();
    throw err;
  }
}
