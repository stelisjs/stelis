import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { SqliteEventStore } from "../../adapters/sqlite/event-store.js";
import { lockLogFile, openLogFile } from "../../adapters/sqlite/log-file.js";
import { SqliteRunLogStore } from "../../adapters/sqlite/run-log-store.js";
import { MemorySignals } from "../../core/runs/services/memory-signals.js";
import { LogCopyFailed } from "./log-copy-failed.js";
import { LogInUse } from "./log-in-use.js";
import { seedProject } from "../../main/seed.js";
import type {
  CopyableLog,
  CopySide,
  LogLocation,
  MigratableLog,
  Stores,
} from "./stores.js";

type SqliteLocation = Extract<LogLocation, { kind: "sqlite" }>;

export function openSqlite(
  { file, shown }: SqliteLocation,
  defer: (undo: () => void | Promise<void>) => void,
): Stores {
  const unlock = lock(
    file,
    `Another \`stelis start\`, \`stelis migrate\` or \`stelis copy-log\` has ${shown} open. Stop it, then start again.`,
  );
  defer(unlock);
  const driver = openLogFile(file);
  defer(() => driver.close());
  const store = new SqliteEventStore(driver);
  store.ensureSchema();
  const runLogs = new SqliteRunLogStore(driver);
  runLogs.ensureSchema();
  return {
    store,
    runLogs,
    openSignals: () => new MemorySignals(),
    seed: async (events, seedData) => {
      if (seedData.length > 0) {
        await seedProject({ store, events, seedData });
      }
    },
  };
}

export function openSqliteToMigrate({
  file,
  shown,
}: SqliteLocation): MigratableLog {
  const unlock = lock(
    file,
    `\`stelis start\` has ${shown} open. Stop it, then migrate.`,
  );
  try {
    const driver = openLogFile(file);
    const store = new SqliteEventStore(driver);
    store.ensureSchema();
    return {
      read: () => store.read(),
      rewrite: async (transform, suffix) => store.rewrite(transform, suffix),
      close: async () => {
        driver.close();
        unlock();
      },
    };
  } catch (err) {
    unlock();
    throw err;
  }
}

export function openSqliteToCopy(
  { file, shown }: SqliteLocation,
  side: CopySide,
): CopyableLog {
  if (side === "source" && !existsSync(file)) {
    throw new LogCopyFailed(`There is no log at ${shown}.`);
  }
  const unlock = lock(
    file,
    `\`stelis start\` has ${shown} open. Stop it, then copy the log.`,
  );
  try {
    const driver = openLogFile(file);
    const store = new SqliteEventStore(driver);
    const runLogs = new SqliteRunLogStore(driver);
    if (side === "target") {
      store.ensureSchema();
      runLogs.ensureSchema();
    } else if (
      driver.query("select 1 from sqlite_master where name = 'events'")
        .length === 0
    ) {
      driver.close();
      throw new LogCopyFailed(`${shown} holds no event log.`);
    }
    return {
      readEvents: () => store.read(),
      readRunLogs: (after) => runLogs.entries({ after }),
      writeEvents: async (rows) => store.writeRows(rows),
      writeRunLogs: async (entries) => runLogs.writeRows(entries),
      isEmpty: async () =>
        (await store.head()) === 0 &&
        (await runLogs.entries()).entries.length === 0,
      count: () => store.count(),
      head: () => store.head(),
      close: async () => {
        driver.close();
        unlock();
      },
    };
  } catch (err) {
    unlock();
    throw err;
  }
}

function lock(file: string, inUse: string): () => void {
  mkdirSync(dirname(file), { recursive: true });
  const unlock = lockLogFile(file);
  if (unlock === undefined) {
    throw new LogInUse(inUse);
  }
  return unlock;
}
