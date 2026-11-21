import { isAbsolute, relative, resolve } from "node:path";
import type { CentralApi, ResolvedApi } from "../core/config/definitions/api.js";
import type { ServedStore } from "../adapters/http/store-routes.js";
import { openCentral } from "./api-client.js";
import { ConfigError } from "../core/config/errors/config-errors.js";
import type { StelisConfig } from "../core/config/services/config.js";
import type { EventRegistry } from "../core/eventsourcing/definitions/event.js";
import type { EventLog } from "../core/eventsourcing/services/event-log.js";
import type {
  EventLogStore,
  SchemaVersionCount,
  StoredEventRow,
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

export interface MigratableLog {
  read(): AsyncGenerator<StoredEventRow>;
  rewrite(
    transform: (row: StoredEventRow) => StoredEventRow,
    suffix: string,
  ): Promise<{ archive: string; copied: number }>;
  close(): Promise<void>;
}

export const DEFAULT_LOG_FILE = ".stelis/log.db";

export type LogLocation =
  | { kind: "sqlite"; file: string; shown: string }
  | { kind: "postgres"; url: string }
  | { kind: "central"; api: CentralApi };

export function logLocation(api: ResolvedApi, cwd: string): LogLocation {
  if (api.kind === "central") {
    return { kind: "central", api };
  }
  const db = api.db ?? DEFAULT_LOG_FILE;
  if (/^postgres(ql)?:\/\//.test(db)) {
    return { kind: "postgres", url: db };
  }
  const file = resolve(cwd, db);
  const inside = relative(cwd, file);
  const shown = inside.startsWith("..") || isAbsolute(inside) ? file : inside;
  return { kind: "sqlite", file, shown };
}

export async function openStores(
  location: LogLocation,
  defer: (undo: () => void | Promise<void>) => void,
  warn: (message: string) => void,
): Promise<Stores> {
  switch (location.kind) {
    case "sqlite":
      return (await import("./sqlite.js")).openSqlite(location, defer);
    case "postgres":
      return (await importPostgres()).openPostgres(location.url, defer);
    case "central":
      return openCentral(location.api, warn);
  }
}

export async function openToMigrate(location: LogLocation): Promise<MigratableLog> {
  switch (location.kind) {
    case "sqlite":
      return (await import("./sqlite.js")).openSqliteToMigrate(location);
    case "postgres":
      return (await importPostgres()).openPostgresToMigrate(location.url);
    case "central":
      throw new ConfigError(
        "`stelis migrate` rewrites the project's own log, so it needs `api: local(...)`.",
      );
  }
}

async function importPostgres(): Promise<typeof import("./postgres.js")> {
  try {
    return await import("./postgres.js");
  } catch (err) {
    if (/\bpackage 'pg'/.test((err as Error | undefined)?.message ?? "")) {
      throw new ConfigError(
        "`db` in `api: local(...)` is a Postgres URL, which needs the `pg` package. " +
          "Add it to the project with `npm install pg`.",
      );
    }
    throw err;
  }
}
