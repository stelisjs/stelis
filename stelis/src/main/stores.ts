import type { ServedStore } from "../adapters/http/store-routes.js";
import type { StelisConfig } from "../core/config/services/config.js";
import type { EventRegistry } from "../core/eventsourcing/definitions/event.js";
import type { EventLog } from "../core/eventsourcing/services/event-log.js";
import type {
  EventLogStore,
  SchemaVersionCount,
} from "../core/eventsourcing/ports/event-log-store.js";
import type { RunLogReads, RunLogSink } from "../core/runs/ports/run-log.js";
import type { Signals } from "../core/runs/ports/signals.js";

export type SeedData = NonNullable<StelisConfig["seedData"]>;

export interface Stores {
  store: EventLogStore & { countSchemaVersions(): Promise<SchemaVersionCount[]> };
  runLogs: RunLogSink & RunLogReads;
  openSignals(warn: (message: string) => void): Signals & { close(): Promise<void> };
  seed(events: EventRegistry, seedData: SeedData): Promise<void>;
}

export function servedStore(log: EventLog, store: Stores["store"]): ServedStore {
  return {
    append: (batch) => log.appendRows(batch),
    read: (options) => store.read(options),
    readLast: (type) => store.readLast(type),
    head: () => store.head(),
    countSchemaVersions: () => store.countSchemaVersions(),
    watch: (wake) => log.subscribe(() => wake()),
  };
}
