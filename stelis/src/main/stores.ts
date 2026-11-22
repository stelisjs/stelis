import { isAbsolute, relative, resolve } from "node:path";
import type {
  CentralApi,
  ResolvedApi,
} from "../core/config/definitions/api.js";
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
import type {
  RunLogEntry,
  RunLogPage,
  RunLogReads,
  RunLogSink,
} from "../core/runs/ports/run-log.js";
import type { Signals } from "../core/runs/ports/signals.js";
import type {
  AnnouncedMachine,
  MachineLink,
} from "../core/runs/ports/machine-link.js";

export type SeedData = NonNullable<StelisConfig["seedData"]>;

export interface Stores {
  store: EventLogStore & {
    countSchemaVersions(): Promise<SchemaVersionCount[]>;
  };
  runLogs: RunLogSink & RunLogReads;
  openSignals(
    warn: (message: string) => void,
  ): Signals & { close(): Promise<void> };
  link?: MachineLink & { close(): Promise<void> };
  seed(events: EventRegistry, seedData: SeedData): Promise<void>;
}

export function servedStore(
  log: EventLog,
  store: Stores["store"],
): ServedStore {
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

export interface CopyableLog {
  readEvents(): AsyncGenerator<StoredEventRow>;
  readRunLogs(after: string): Promise<RunLogPage>;
  writeEvents(rows: readonly StoredEventRow[]): Promise<void>;
  writeRunLogs(entries: readonly RunLogEntry[]): Promise<void>;
  isEmpty(): Promise<boolean>;
  count(): Promise<number>;
  head(): Promise<number>;
  close(): Promise<void>;
}

export type CopySide = "source" | "target";

export const DEFAULT_LOG_FILE = ".stelis/log.db";

export type LogLocation = OwnLog | { kind: "central"; api: CentralApi };

export type OwnLog =
  | { kind: "sqlite"; file: string; shown: string }
  | { kind: "postgres"; url: string };

export function logLocation(api: ResolvedApi, cwd: string): LogLocation {
  if (api.kind === "central") {
    return { kind: "central", api };
  }
  return dbLocation(api.db ?? DEFAULT_LOG_FILE, cwd);
}

export function dbLocation(db: string, cwd: string): OwnLog {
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
  hello: AnnouncedMachine,
  defer: (undo: () => void | Promise<void>) => void,
  warn: (message: string) => void,
): Promise<Stores> {
  switch (location.kind) {
    case "sqlite":
      return (await import("./sqlite.js")).openSqlite(location, defer);
    case "postgres":
      return (await importPostgres()).openPostgres(location.url, defer);
    case "central":
      return openCentral(location.api, hello, warn);
  }
}

export async function openToMigrate(
  location: LogLocation,
): Promise<MigratableLog> {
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

export async function openToCopy(
  location: OwnLog,
  side: CopySide,
): Promise<CopyableLog> {
  switch (location.kind) {
    case "sqlite":
      return (await import("./sqlite.js")).openSqliteToCopy(location, side);
    case "postgres":
      return (await importPostgres()).openPostgresToCopy(location.url, side);
  }
}

export function describeLog(location: OwnLog): string {
  return location.kind === "sqlite" ? location.shown : redactUrl(location.url);
}

export function redactUrl(db: string): string {
  try {
    const url = new URL(db);
    if (url.password) {
      url.password = "***";
    }
    return url.toString();
  } catch {
    return db;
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
