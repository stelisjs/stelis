import type { ServedStore } from "../adapters/http/web/store-api.js";
import type { EventLog } from "../core/eventsourcing/services/event-log.js";
import type {
  EventLogStore,
  SchemaVersionCount,
} from "../core/eventsourcing/ports/event-log-store.js";

export function servedStore(
  log: EventLog,
  store: EventLogStore & {
    countSchemaVersions(): Promise<SchemaVersionCount[]>;
    count?(): Promise<number>;
  },
): ServedStore {
  return {
    append: (batch) => log.appendRows(batch),
    read: (options) => store.read(options),
    readLast: (type) => store.readLast(type),
    head: () => store.head(),
    countSchemaVersions: () => store.countSchemaVersions(),
    ...(store.count === undefined ? {} : { count: () => store.count!() }),
    watch: (wake) => log.subscribe(() => wake()),
  };
}
