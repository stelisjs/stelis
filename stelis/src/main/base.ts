import { Pool } from "pg";
import type { ResolvedStelisConfig } from "../core/config/services/config.js";
import { assertSingleStelisCopy, loadConfig } from "../adapters/fs/load-config.js";
import { EventLog } from "../core/eventsourcing/services/event-log.js";
import { createLogGetState } from "../core/eventsourcing/services/get-state.js";
import { EventStore } from "../adapters/postgres/event-store.js";
import { buildEventRegistry, type EventRegistry } from "../core/eventsourcing/definitions/event.js";
import {
  buildCommandRegistry,
  buildQueryRegistry,
  type CommandRegistry,
  type QueryRegistry,
} from "../core/eventsourcing/definitions/command.js";
import type { GetState } from "../core/eventsourcing/definitions/projection.js";
import { RunLogRecorder } from "../core/runs/services/run-log-recorder.js";
import { RunLogStore } from "../adapters/postgres/run-log-store.js";
import { PostgresSignals } from "../adapters/postgres/signals.js";
import { reachingPostgres } from "../adapters/postgres/sql.js";
import { UnreadableLog } from "../core/eventsourcing/errors/event-errors.js";
import { unreadableVersions } from "../core/eventsourcing/services/upcast.js";
import { stelisCommands, stelisQueries } from "../core/system/commands/stelis-commands.js";
import { stelisEvents } from "../core/system/events/stelis-events.js";
import { RunBoard } from "../core/runs/services/run-board.js";
import { RunService } from "../core/runs/services/run-service.js";
import type { ReactionRouter } from "../core/runs/services/reaction-router.js";
import { PluginSettings } from "../core/plugins/services/plugin-settings.js";
import { SessionTypeRegistry } from "../core/sessions/services/session-type-registry.js";
import { reason } from "../shared/reason.js";
import { LogInUse } from "./log-in-use.js";
import { seedProject } from "./seed.js";
import type { Placement } from "./placement.js";

export interface Base {
  cwd: string;
  config: ResolvedStelisConfig;
  placement: Placement;
  log: EventLog;
  events: EventRegistry;
  commands: CommandRegistry;
  queries: QueryRegistry;
  runLogs: RunLogStore;
  runLogRecorder: RunLogRecorder;
  pluginSettings: PluginSettings;
  getState: GetState;
  runBoard: RunBoard;
  runService: RunService;
  sessionTypes: SessionTypeRegistry;
  signals?: PostgresSignals;
  reactions?: ReactionRouter;
  defer: (undo: () => void | Promise<void>) => void;
  unwind: () => Promise<void>;
  warn: (message: string) => void;
}

export async function openBase(
  cwd: string,
  place: (config: ResolvedStelisConfig) => Placement,
): Promise<Base> {
  assertSingleStelisCopy(cwd);
  const {
    config,
    events: projectEvents,
    commands: projectCommands,
    queries: projectQueries,
  } = await loadConfig(cwd);
  const placement = place(config);
  const { split } = placement;

  const pool = new Pool({ connectionString: config.db });
  const started: (() => void | Promise<void>)[] = [async () => await pool.end()];
  const defer = (undo: () => void | Promise<void>) => {
    started.push(undo);
  };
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
    const unlock = await reachingPostgres(config.db, () => store.lock("shared"));
    if (unlock === undefined) {
      throw new LogInUse("`stelis migrate` is rewriting the event log. Start again once it ends.");
    }
    defer(unlock);
    await store.ensureSchema();

    const runLogs = new RunLogStore(pool);
    await reachingPostgres(config.db, () => runLogs.ensureSchema());
    const runLogRecorder = new RunLogRecorder({ store: runLogs, warn });
    defer(async () => await runLogRecorder.close());

    const events: EventRegistry = new Map([...buildEventRegistry(stelisEvents), ...projectEvents]);
    const commands: CommandRegistry = new Map([
      ...buildCommandRegistry(stelisCommands),
      ...projectCommands,
    ]);
    const queries: QueryRegistry = new Map([
      ...buildQueryRegistry(stelisQueries),
      ...projectQueries,
    ]);
    const unreadable = unreadableVersions(await store.countSchemaVersions(), events);
    if (unreadable.length > 0) {
      throw new UnreadableLog(unreadable);
    }
    if (config.seedData.length > 0) {
      await seedProject({ store, events, seedData: config.seedData });
    }
    const log = new EventLog({ store, registry: events, commands });
    let signals: PostgresSignals | undefined;
    if (split) {
      defer(await log.follow());
      signals = new PostgresSignals(pool, { warn });
      const opened = signals;
      defer(async () => await opened.close());
    }
    const pluginSettings = new PluginSettings(config.plugins, log);
    const getState = createLogGetState(log, config.cacheProjections);

    const runBoard = new RunBoard({ log, warn });
    await runBoard.start();
    defer(() => runBoard.stop());

    const base: Base = {
      cwd,
      config,
      placement,
      log,
      events,
      commands,
      queries,
      runLogs,
      runLogRecorder,
      pluginSettings,
      getState,
      runBoard,
      runService: new RunService({
        log,
        runBoard,
        isCommandRunning: (commandId): boolean => base.reactions?.isRunning(commandId) ?? false,
      }),
      sessionTypes: new SessionTypeRegistry({ log, types: config.sessionTypes, warn }),
      ...(signals === undefined ? {} : { signals }),
      defer,
      unwind,
      warn,
    };
    await base.sessionTypes.start();
    defer(() => base.sessionTypes.stop());
    return base;
  } catch (err) {
    await unwind();
    throw err;
  }
}

function warn(message: string): void {
  console.warn(message);
}
