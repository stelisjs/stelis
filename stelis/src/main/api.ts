import {
  bearerOf,
  requestAccess,
  tokenCheck,
} from "../adapters/http/web/access.js";
import { errorResponse, HttpError } from "../adapters/http/web/errors.js";
import {
  admitStream,
  openStream,
  type StreamAdmission,
} from "../adapters/http/web/live-stream.js";
import {
  machineSession,
  type MachineState,
} from "../adapters/http/web/machine-session.js";
import { allowedOrigins } from "../adapters/http/web/origins.js";
import { commandRoutes } from "../adapters/http/web/routes/commands.js";
import { eventRoutes } from "../adapters/http/web/routes/events.js";
import { healthRoutes } from "../adapters/http/web/routes/health.js";
import { queryRoutes } from "../adapters/http/web/routes/queries.js";
import type {
  SocketSession,
  TextSocket,
} from "../adapters/http/web/socket-session.js";
import { storeApiRoutes } from "../adapters/http/web/store-api.js";
import { prefixed, serveRoutes } from "../adapters/http/web/web-routes.js";
import type { SqliteDriver } from "../adapters/sqlite/driver.js";
import { SqliteEventStore } from "../adapters/sqlite/event-store.js";
import { SqliteRouterState } from "../adapters/sqlite/router-state.js";
import { SqliteRunLogStore } from "../adapters/sqlite/run-log-store.js";
import { SqliteTimers } from "../adapters/sqlite/timers.js";
import { ConfigError } from "../core/config/errors/config-errors.js";
import {
  assertEveryCommandHandled,
  resolveConfig,
  type ResolvedGroup,
  type ResolvedStelisConfig,
} from "../core/config/services/config.js";
import { registryHandler } from "../core/eventsourcing/handlers/registry-handler.js";
import {
  FULL_ACCESS,
  roleAccess,
  type Access,
} from "../core/eventsourcing/services/access.js";
import { EventLog } from "../core/eventsourcing/services/event-log.js";
import { createLogGetState } from "../core/eventsourcing/services/get-state.js";
import { Queries } from "../core/eventsourcing/services/queries.js";
import { isChatCommand } from "../core/bots/handlers/chat-handlers.js";
import { runHandlers } from "../core/runs/handlers/run-handlers.js";
import {
  isQueryHandler,
  STARTS_RUNS,
} from "../core/runs/definitions/reaction.js";
import type {
  AnnouncedMachine,
  MachinePresence,
} from "../core/runs/ports/machine-link.js";
import { Machines } from "../core/runs/services/machines.js";
import { MemorySignals } from "../core/runs/services/memory-signals.js";
import { ReactionRouter } from "../core/runs/services/reaction-router.js";
import { RunBoard } from "../core/runs/services/run-board.js";
import { RunLogRecorder } from "../core/runs/services/run-log-recorder.js";
import { RunService } from "../core/runs/services/run-service.js";
import { LIVE_STREAM_PATH } from "../shared/live-stream.js";
import { MACHINE_PATH } from "../shared/machine-socket.js";
import { appNameOf } from "../shared/served-ui.js";
import { noSteps } from "./no-steps.js";
import { placeProcess } from "./placement.js";
import { withStelisEntries } from "./registries.js";
import { seedProject } from "./seed.js";
import { servedStore } from "./served-store.js";

const WORKER_MACHINE = "the Cloudflare Worker";

export interface ApiHost {
  driver: SqliteDriver;
  setAlarm(at: number | undefined): void;
  token: string;
}

export type Admitted =
  | { kind: "page"; stream: StreamAdmission }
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
  refuseWhatTheWorkerCannotRun(resolved, groups);
  if (resolved.roles === undefined) {
    console.warn(
      "The config has no `roles`, so this API answers only requests that carry STELIS_TOKEN.",
    );
  }
  const registries = withStelisEntries(loaded);
  const firstUi = resolved.ui[0];

  return {
    firstUi: firstUi === undefined ? undefined : appNameOf(firstUi.entrypoint),
    async open({ driver, setAlarm, token }) {
      const { events, commands, queries: queryRegistry } = registries;
      const store = new SqliteEventStore(driver);
      store.ensureSchema();
      const runLogs = new SqliteRunLogStore(driver);
      runLogs.ensureSchema();
      const state = new SqliteRouterState(driver);
      state.ensureSchema();
      const timers = new SqliteTimers(driver, setAlarm);
      timers.ensureSchema();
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

      const log = new EventLog({ store, registry: events, commands });
      const signals = new MemorySignals();
      const getState = createLogGetState(log, resolved.cacheProjections);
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
        warn,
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
      ];
      assertEveryCommandHandled(commands, handlers);
      reactions = new ReactionRouter({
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
        ...prefixed(
          "/api",
          storeApiRoutes({
            store: servedStore(log, store),
            runLogs,
            signals,
            checkToken,
          }),
        ),
      ];
      const serve = serveRoutes(routes, { accessOf, allowedOrigin, warn });
      const current = new Map<string, TextSocket>();
      const accessOfRole = (role: string | undefined): Access =>
        role === undefined
          ? FULL_ACCESS
          : roleAccess(role, roles?.[role] ?? []);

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
            return openStream(socket, admitted.stream, {
              log,
              access: accessOfRole(admitted.stream.role),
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
): void {
  const grouped = Object.values(config.groups);
  const groupedHandlers = new Set(grouped.flatMap((group) => group.handlers));
  const groupedManagers = new Set(
    grouped.flatMap((group) => Object.keys(group.processManagers)),
  );
  const ungrouped: ResolvedGroup = {
    handlers: config.handlers.filter((def) => !groupedHandlers.has(def)),
    processManagers: Object.fromEntries(
      Object.entries(config.processManagers).filter(
        ([name]) => !groupedManagers.has(name),
      ),
    ),
  };
  const places: [string, ResolvedGroup][] = [
    ...groups.map((group): [string, ResolvedGroup] => [
      `in group "${group}"`,
      config.groups[group]!,
    ]),
    ["in no group", ungrouped],
  ];
  for (const [where, members] of places) {
    const refused = refusedMember(members);
    if (refused !== undefined) {
      throw new ConfigError(
        `${refused.member} ${where} ${refused.why}, which the Cloudflare Worker cannot run. ` +
          `List it in a group that a machine runs.`,
      );
    }
  }
}

function refusedMember(
  members: ResolvedGroup,
): { member: string; why: string } | undefined {
  for (const [name, def] of Object.entries(members.processManagers)) {
    const keeps = [
      ...(def.debounce === undefined ? [] : ["`debounce`"]),
      ...(def.concurrency.key === undefined ? [] : ["a `concurrency.key`"]),
    ];
    if (keeps.length > 0) {
      return {
        member: `Process manager "${name}"`,
        why: `sets ${keeps.join(" and ")}`,
      };
    }
  }
  for (const def of members.handlers) {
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
      return { member: `Handler for "${def.trigger.name}"`, why };
    }
  }
  return undefined;
}

function warn(message: string): void {
  console.warn(message);
}
