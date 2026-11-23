import type { ResolvedStelisConfig } from "../../core/config/services/config.js";
import {
  assertSingleStelisCopy,
  loadConfig,
} from "../../adapters/fs/load-config.js";
import { EventLog } from "../../core/eventsourcing/services/event-log.js";
import { createLogGetState } from "../../core/eventsourcing/services/get-state.js";
import type { EventRegistry } from "../../core/eventsourcing/definitions/event.js";
import type {
  CommandRegistry,
  QueryRegistry,
} from "../../core/eventsourcing/definitions/command.js";
import type { GetState } from "../../core/eventsourcing/definitions/projection.js";
import { RunLogRecorder } from "../../core/runs/services/run-log-recorder.js";
import type { RunLogReads, RunLogSink } from "../../core/runs/ports/run-log.js";
import type { Signals } from "../../core/runs/ports/signals.js";
import type { MachineLink } from "../../core/runs/ports/machine-link.js";
import type { MachineIdentity } from "../../core/runs/services/command-claims.js";
import { UnreadableLog } from "../../core/eventsourcing/errors/event-errors.js";
import { unreadableVersions } from "../../core/eventsourcing/services/upcast.js";
import { RunBoard } from "../../core/runs/services/run-board.js";
import { RunService } from "../../core/runs/services/run-service.js";
import type { ReactionRouter } from "../../core/runs/services/reaction-router.js";
import { PluginSettings } from "../../core/plugins/services/plugin-settings.js";
import { SessionTypeRegistry } from "../../core/sessions/services/session-type-registry.js";
import { reason } from "../../shared/reason.js";
import type { Placement } from "../../main/placement.js";
import { openApi } from "./api-client.js";
import type { ApiAttachments } from "../../adapters/api-client/attachments.js";
import { withStelisEntries } from "../../main/registries.js";
import {
  logLocation,
  openStores,
  type LogLocation,
  type Stores,
} from "./stores.js";

export interface Base {
  cwd: string;
  config: ResolvedStelisConfig;
  placement: Placement;
  logLocation: LogLocation;
  log: EventLog;
  store: Stores["store"];
  events: EventRegistry;
  commands: CommandRegistry;
  queries: QueryRegistry;
  runLogs: RunLogSink & RunLogReads;
  runLogRecorder: RunLogRecorder;
  pluginSettings: PluginSettings;
  getState: GetState;
  runBoard: RunBoard;
  runService: RunService;
  sessionTypes: SessionTypeRegistry;
  signals: Signals;
  link?: MachineLink;
  files?: ApiAttachments;
  reactions?: ReactionRouter;
  defer: (undo: () => void | Promise<void>) => void;
  unwind: () => Promise<void>;
  warn: (message: string) => void;
}

export async function openBase(
  cwd: string,
  place: (config: ResolvedStelisConfig) => Placement,
  self: MachineIdentity,
): Promise<Base> {
  assertSingleStelisCopy(cwd);
  const loaded = await loadConfig(cwd);
  const { config } = loaded;
  const placement = place(config);
  const location = logLocation(config.api, cwd);

  const started: (() => void | Promise<void>)[] = [];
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
    const hello = { ...self, groups: [...placement.groups] };
    const stores: Stores = placement.api
      ? await openStores(location, defer)
      : openApi(config.api, hello, warn);
    const { store, runLogs, link, files } = stores;
    if (link !== undefined) {
      defer(() => link.close());
    }
    const runLogRecorder = new RunLogRecorder({ store: runLogs, warn });
    defer(async () => await runLogRecorder.close());

    const { events, commands, queries } = withStelisEntries(loaded);
    const unreadable = unreadableVersions(
      await store.countSchemaVersions(),
      events,
    );
    if (unreadable.length > 0) {
      throw new UnreadableLog(unreadable);
    }
    await stores.seed(events, config.seedData);
    const log = new EventLog({ store, registry: events, commands, warn });
    if (!placement.api) {
      defer(await log.follow());
    }
    const signals = stores.openSignals(warn);
    defer(async () => await signals.close());
    const pluginSettings = new PluginSettings(config.plugins, log);
    const getState = createLogGetState(log, config.cacheProjections);

    const runBoard = new RunBoard({ log, warn });
    await runBoard.start();
    defer(() => runBoard.stop());

    const base: Base = {
      cwd,
      config,
      placement,
      logLocation: location,
      log,
      store,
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
        isCommandRunning: (commandId): boolean =>
          base.reactions?.isRunning(commandId) ?? false,
      }),
      sessionTypes: new SessionTypeRegistry({
        log,
        types: config.sessionTypes,
        warn,
      }),
      signals,
      ...(link === undefined ? {} : { link }),
      ...(files === undefined ? {} : { files }),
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
