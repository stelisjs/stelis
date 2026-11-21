import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { SqliteEventStore } from "../adapters/sqlite/event-store.js";
import { lockLogFile, openLogFile } from "../adapters/sqlite/log-file.js";
import { SqliteRunLogStore } from "../adapters/sqlite/run-log-store.js";
import { MemorySignals } from "../core/runs/services/memory-signals.js";
import { LogInUse } from "./log-in-use.js";
import { seedProject } from "./seed.js";
import type { LogLocation, MigratableLog, Stores } from "./stores.js";

type SqliteLocation = Extract<LogLocation, { kind: "sqlite" }>;

export function openSqlite(
  { file, shown }: SqliteLocation,
  defer: (undo: () => void | Promise<void>) => void,
): Stores {
  const unlock = lock(
    file,
    `Another \`stelis start\` or \`stelis migrate\` has ${shown} open. Stop it, then start again.`,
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

export function openSqliteToMigrate({ file, shown }: SqliteLocation): MigratableLog {
  const unlock = lock(file, `\`stelis start\` has ${shown} open. Stop it, then migrate.`);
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

function lock(file: string, inUse: string): () => void {
  mkdirSync(dirname(file), { recursive: true });
  const unlock = lockLogFile(file);
  if (unlock === undefined) {
    throw new LogInUse(inUse);
  }
  return unlock;
}
