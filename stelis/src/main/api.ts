import {
  bearerOf,
  requestAccess,
  tokenCheck,
} from "../adapters/http/web/access.js";
import { errorResponse, HttpError } from "../adapters/http/web/errors.js";
import {
  admitSocket,
  admitStream,
  openStream,
  type StreamAdmission,
  type StreamStart,
} from "../adapters/http/web/live-stream.js";
import {
  machineSession,
  type MachineState,
} from "../adapters/http/web/machine-session.js";
import { allowedOrigins } from "../adapters/http/web/origins.js";
import { commandRoutes } from "../adapters/http/web/routes/commands.js";
import { eventRoutes } from "../adapters/http/web/routes/events.js";
import {
  attachmentRoutes,
  uploadRoutes,
} from "../adapters/http/web/routes/attachments.js";
import { healthRoutes } from "../adapters/http/web/routes/health.js";
import { queryRoutes } from "../adapters/http/web/routes/queries.js";
import type {
  SocketSession,
  TextSocket,
} from "../adapters/http/web/socket-session.js";
import { storeApiRoutes } from "../adapters/http/web/store-api.js";
import {
  terminalRunId,
  terminalSession,
  type TerminalAdmission,
} from "../adapters/http/web/terminal-session.js";
import { prefixed, serveRoutes } from "../adapters/http/web/web-routes.js";
import type { SqliteDriver } from "../adapters/sqlite/driver.js";
import { SqliteEventStore } from "../adapters/sqlite/event-store.js";
import { SqliteKeptTerminals } from "../adapters/sqlite/kept-terminals.js";
import { SqliteProjectionStates } from "../adapters/sqlite/projection-states.js";
import { SqliteRouterState } from "../adapters/sqlite/router-state.js";
import { BucketRunLogs } from "../adapters/sqlite/bucket-run-logs.js";
import { SqliteTimers } from "../adapters/sqlite/timers.js";
import { ConfigError } from "../core/config/errors/config-errors.js";
import {
  assertEveryCommandHandled,
  resolveConfig,
  type HandlerList,
  type ResolvedStelisConfig,
} from "../core/config/services/config.js";
import { registryHandler } from "../core/eventsourcing/handlers/registry-handler.js";
import { listWorkflowsHandler } from "../core/workflows/definitions/workflow.js";
import {
  FULL_ACCESS,
  roleAccess,
  type Access,
  type UserRoleEntry,
} from "../core/eventsourcing/services/access.js";
import { EventLog } from "../core/eventsourcing/services/event-log.js";
import { storedFolds } from "../core/eventsourcing/services/stored-folds.js";
import { Queries } from "../core/eventsourcing/services/queries.js";
import { readModelsElsewhere } from "../core/eventsourcing/services/read-models.js";
import { isChatCommand } from "../core/bots/handlers/chat-handlers.js";
import { openChannels } from "../core/bots/projections/open-channels.js";
import { BucketAttachments } from "../core/bots/services/bucket-attachments.js";
import { runHandlers } from "../core/runs/handlers/run-handlers.js";
import {
  isQueryHandler,
  STARTS_RUNS,
} from "../core/runs/definitions/reaction.js";
import type {
  AnnouncedMachine,
  MachinePresence,
} from "../core/runs/ports/machine-link.js";
import type { Bucket } from "../core/runs/ports/bucket.js";
import { Machines } from "../core/runs/services/machines.js";
import { MemorySignals } from "../core/runs/services/memory-signals.js";
import { remoteTerminals } from "../core/runs/services/remote-terminals.js";
import { watchKeys } from "../core/runs/services/terminals.js";
import { TerminalKeyPressed } from "../core/system/events/stelis-events.js";
import { ReactionRouter } from "../core/runs/services/reaction-router.js";
import { RunBoard } from "../core/runs/services/run-board.js";
import { RunLogRecorder } from "../core/runs/services/run-log-recorder.js";
import { RunService } from "../core/runs/services/run-service.js";
import { LIVE_STREAM_PATH } from "../shared/live-stream.js";
import { MACHINE_PATH } from "../shared/machine-socket.js";
import { hashText } from "../shared/hash.js";
import { reason } from "../shared/reason.js";
import { appNameOf } from "../shared/served-ui.js";
import { migrateLog } from "./migrate-log.js";
import { noSteps } from "./no-steps.js";
import { placeProcess, type Placement } from "./placement.js";
import { withStelisEntries } from "./registries.js";
import { seedProject } from "./seed.js";
import { servedStore } from "./served-store.js";

const WORKER_MACHINE = "the Cloudflare Worker";

export interface ApiHost {
  driver: SqliteDriver;
  bucket: Bucket;
  setAlarm(at: number | undefined): void;
  token: string;
}

export type Admitted =
  | { kind: "page"; stream: StreamAdmission }
  | { kind: "terminal"; terminal: TerminalAdmission }
  | { kind: "machine"; state: MachineState };

export interface OpenedApi {
  head: number;
  fetch(request: Request): Promise<Response>;
  admit(request: Request): Promise<Response | Admitted>;
  session(
    socket: TextSocket,
    admitted: Admitted,
    save: (admitted: Admitted) => void,
  ): SocketSession;
  alarm(): void;
}

export interface CheckedApi {
  firstUi: string | undefined;
  open(host: ApiHost): Promise<OpenedApi>;
}

export function checkApi(
  config: unknown,
  groups: readonly string[],
): CheckedApi {
  const loaded = resolveConfig(config, "config.ts");
  const resolved = loaded.config;
  const placement = placeProcess(resolved, { api: true, groups });
  refuseWhatTheWorkerCannotRun(resolved, groups, placement);
  if (resolved.roles === undefined) {
    console.warn(
      "The config has no `roles`, so this API answers only requests that carry STELIS_TOKEN.",
    );
  }
  const registries = withStelisEntries(loaded);
  const firstUi = resolved.ui[0];

  return {
    firstUi: firstUi === undefined ? undefined : appNameOf(firstUi.entrypoint),
    async open({ driver, bucket, setAlarm, token }) {
      const { events, commands, queries: queryRegistry } = registries;
      const store = new SqliteEventStore(driver);
      store.ensureSchema();
      const runLogs = new BucketRunLogs(driver, bucket, { warn });
      runLogs.ensureSchema();
      const state = new SqliteRouterState(driver);
      state.ensureSchema();
      const timers = new SqliteTimers(driver, setAlarm);
      timers.ensureSchema();
      const projectionStates = new SqliteProjectionStates(driver);
      projectionStates.ensureSchema();
      const keptTerminals = new SqliteKeptTerminals(driver);
      keptTerminals.ensureSchema();
      const head = await store.head();
      if (resolved.seedData.length > 0) {
        await seedProject({
          store: {
            seedIfEmpty: async (seed) => {
              if ((await store.head()) === 0) {
                await seed(store);
              }
            },
          },
          events,
          seedData: resolved.seedData,
        });
      }

      const log = new EventLog({ store, registry: events, commands, warn });
      const signals = new MemorySignals();
      const folds = storedFolds(log, projectionStates, warn);
      const { getState } = folds;
      const runLogRecorder = new RunLogRecorder({ store: runLogs, warn });
      const runBoard = new RunBoard({ log, warn });
      await runBoard.start();
      let reactions: ReactionRouter | undefined;
      const runService = new RunService({
        log,
        runBoard,
        isCommandRunning: (commandId) =>
          reactions?.isRunning(commandId) ?? false,
      });
      const machines = new Machines({
        log,
        signals,
        commands: () => reactions?.inFlight() ?? [],
        runs: {
          all: () => runService.list(),
          fail: (runId, data) => runService.fail(runId, data),
        },
        timers,
        kept: keptTerminals,
        warn,
      });
      const terminals = remoteTerminals(signals, machines, { timers, warn });
      const keys = watchKeys(terminals, (runId, key) => {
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
      });
      const handlers = [
        ...resolved.handlers,
        ...runHandlers({
          runs: runService,
          runLogs,
          reactions: (): ReactionRouter => reactions!,
          machines,
        }),
        registryHandler({ events, commands, queries: queryRegistry }),
        listWorkflowsHandler(resolved.workflows),
      ];
      assertEveryCommandHandled(commands, handlers);
      const files = new BucketAttachments(bucket, resolved.uploads);
      reactions = new ReactionRouter({
        attachments: files,
        log,
        processManagers: resolved.processManagers,
        handlers,
        local: new Set(handlers.filter(placement.runsHandler)),
        localProcessManagers: new Set(
          Object.keys(resolved.processManagers).filter(
            placement.runsProcessManager,
          ),
        ),
        api: true,
        getState,
        executor: noSteps,
        runs: runService,
        recordOutput: (runId, chunk) => runLogRecorder.record(runId, chunk),
        timers,
        state,
        warn,
      });

      const queries = new Queries({
        queries: queryRegistry,
        handlers,
        getState,
        readModel: readModelsElsewhere(resolved.readModels),
        warn,
      });
      const roles = resolved.roles;
      const accessOf = requestAccess(
        { roles, token, tokenOnly: roles === undefined },
        queries,
      );
      const allowedOrigin = allowedOrigins(
        resolved.api.kind === "local" ? resolved.api.origins : undefined,
      );
      const checkToken = tokenCheck(token);
      const self: AnnouncedMachine[] =
        groups.length === 0
          ? []
          : [
              {
                machineId: WORKER_MACHINE,
                machine: WORKER_MACHINE,
                groups: [...groups],
              },
            ];
      const presence: MachinePresence = {
        opened: (machine) => [...machines.opened(machine), ...self],
        closed: (machineId, clean) => machines.closed(machineId, clean),
      };
      const routes = [
        ...healthRoutes(),
        ...eventRoutes({ log }),
        ...commandRoutes({ log, reactions }),
        ...queryRoutes({ queries }),
        ...attachmentRoutes({ files }),
        ...uploadRoutes({
          files,
          log,
          router: reactions,
          isOpen: async (channelId) =>
            (await getState(openChannels))[channelId] === true,
        }),
        ...prefixed(
          "/api",
          storeApiRoutes({
            store: servedStore(log, store),
            runLogs,
            signals,
            checkToken,
            importRows: (rows) =>
              reactions!.adopt(async () => {
                await log.importRows(rows, (copied) =>
                  store.importRows(copied),
                );
                return rows.at(-1)?.globalPosition ?? 0;
              }),
            importRunLogs: (entries) => runLogs.writeRows(entries),
            migrate: (dryRun) => migrateLog(store, events, dryRun),
          }),
        ),
      ];
      const serve = serveRoutes(routes, { accessOf, allowedOrigin, warn });
      const current = new Map<string, TextSocket>();
      const accessOfRole = (role: string | undefined): Access =>
        role === undefined
          ? FULL_ACCESS
          : roleAccess(role, roles?.[role] ?? []);
      const snapshotStart = async (
        { snapshot, role }: StreamAdmission,
        access: Access,
      ): Promise<StreamStart | undefined> => {
        const snapshots = resolved.ui.find(
          (ui) => ui.entrypoint === snapshot,
        )?.snapshots;
        if (snapshots === undefined) {
          return undefined;
        }
        const position = await store.head();
        const scope =
          role === undefined
            ? undefined
            : {
                name: roleScopeName(role, roles?.[role] ?? []),
                reads: access.reads,
              };
        const states: Record<string, unknown> = {};
        for (const [name, source] of Object.entries(snapshots)) {
          states[name] = await folds.stateAt(source, position, scope);
        }
        return { position, states: JSON.stringify(states) };
      };

      await machines.start();
      await reactions.start();
      machines.watch();

      return {
        head,
        async fetch(request) {
          const response = await serve(request);
          if (response !== undefined) {
            return response;
          }
          const { pathname } = new URL(request.url);
          return errorResponse(
            new HttpError(
              404,
              "not_found",
              `No route for ${request.method} ${pathname}.`,
            ),
          );
        },
        async admit(request) {
          const { pathname } = new URL(request.url);
          if (pathname === LIVE_STREAM_PATH) {
            const admitted = await admitStream(request, {
              accessOf,
              allowedOrigin,
              checksTokens: true,
            });
            return admitted instanceof Response
              ? admitted
              : { kind: "page", stream: admitted.admission };
          }
          const runId = terminalRunId(pathname);
          if (runId !== undefined) {
            const admitted = await admitSocket(request, {
              accessOf,
              allowedOrigin,
              checksTokens: true,
            });
            if (admitted instanceof Response) {
              return admitted;
            }
            if (admitted.access.role !== undefined) {
              return new Response(null, { status: 403 });
            }
            return terminals.has(runId)
              ? { kind: "terminal", terminal: { runId } }
              : new Response(null, { status: 404 });
          }
          if (pathname === MACHINE_PATH) {
            const bearer = bearerOf(request.headers.get("authorization"));
            return bearer !== undefined && checkToken(bearer)
              ? { kind: "machine", state: { channels: [] } }
              : new Response(null, { status: 401 });
          }
          return new Response(null, { status: 404 });
        },
        session(socket, admitted, save) {
          if (admitted.kind === "page") {
            const { stream } = admitted;
            const access = accessOfRole(stream.role);
            return openStream(socket, stream, {
              log,
              access,
              ...(stream.resumed || stream.snapshot === undefined
                ? {}
                : { start: snapshotStart(stream, access) }),
              sessions: keys,
              save: (next) => save({ kind: "page", stream: next }),
            });
          }
          if (admitted.kind === "terminal") {
            return terminalSession(socket, admitted.terminal, {
              terminals,
              keys,
              save: (next) => save({ kind: "terminal", terminal: next }),
            });
          }
          return machineSession(
            socket,
            {
              watch: (wake) => log.subscribe(() => wake()),
              signals,
              presence,
              current,
              warn,
            },
            {
              ...(admitted.state.hello === undefined
                ? {}
                : { restored: admitted.state }),
              save: (machine) => save({ kind: "machine", state: machine }),
            },
          );
        },
        alarm() {
          timers.fireDue();
        },
      };
    },
  };
}

function refuseWhatTheWorkerCannotRun(
  config: ResolvedStelisConfig,
  groups: readonly string[],
  placement: Placement,
): void {
  const grouped = new Set(
    Object.values(config.groups).flatMap((group) => group.handlers),
  );
  const places: [string, HandlerList][] = [
    ...groups.map((group): [string, HandlerList] => [
      `in group "${group}"`,
      config.groups[group]!.handlers,
    ]),
    ["in no group", config.handlers.filter((def) => !grouped.has(def))],
  ];
  const readModel = Object.keys(config.readModels).find(
    placement.runsReadModel,
  );
  if (readModel !== undefined) {
    throw new ConfigError(
      `Read model "${readModel}" would run on the Cloudflare Worker, which cannot run read models. ` +
        `A read model of the config goes in a group that a machine runs. A read model of a plugin runs with the API.`,
    );
  }
  for (const [where, handlers] of places) {
    for (const def of handlers) {
      if (isQueryHandler(def)) {
        continue;
      }
      const why =
        def[STARTS_RUNS] === true
          ? "starts runs"
          : isChatCommand(def.trigger.name)
            ? "hosts the bots"
            : undefined;
      if (why !== undefined) {
        throw new ConfigError(
          `Handler for "${def.trigger.name}" ${where} ${why}, which the Cloudflare Worker cannot run. ` +
            `List it in a group that a machine runs.`,
        );
      }
    }
  }
}

function roleScopeName(
  role: string,
  entries: readonly UserRoleEntry[],
): string {
  const names = [...new Set(entries.map((def) => def.name))].sort();
  return `role:${role}:${hashText(names.join("\n"))}`;
}

function warn(message: string): void {
  console.warn(message);
}
