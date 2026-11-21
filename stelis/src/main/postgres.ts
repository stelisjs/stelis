import { Pool } from "pg";
import { EventStore } from "../adapters/postgres/event-store.js";
import { RunLogStore } from "../adapters/postgres/run-log-store.js";
import { reachingPostgres } from "../adapters/postgres/sql.js";
import { MemorySignals } from "../core/runs/services/memory-signals.js";
import { LogInUse } from "./log-in-use.js";
import { seedProject } from "./seed.js";
import type { MigratableLog, Stores } from "./stores.js";

export async function openPostgres(
  url: string,
  defer: (undo: () => void | Promise<void>) => void,
): Promise<Stores> {
  const pool = new Pool({ connectionString: url });
  defer(async () => await pool.end());
  const store = new EventStore(pool);
  const unlock = await reachingPostgres(url, () => store.lock("shared"));
  if (unlock === undefined) {
    throw new LogInUse("`stelis migrate` is rewriting the event log. Start again once it ends.");
  }
  defer(unlock);
  await store.ensureSchema();
  const runLogs = new RunLogStore(pool);
  await reachingPostgres(url, () => runLogs.ensureSchema());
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

export async function openPostgresToMigrate(url: string): Promise<MigratableLog> {
  const pool = new Pool({ connectionString: url });
  try {
    const store = new EventStore(pool);
    const unlock = await reachingPostgres(url, () => store.lock("exclusive"));
    if (unlock === undefined) {
      throw new LogInUse("`stelis start` is running against this database. Stop it, then migrate.");
    }
    try {
      await store.ensureSchema();
    } catch (err) {
      await unlock();
      throw err;
    }
    return {
      read: () => store.read(),
      rewrite: (transform, suffix) => store.rewrite(transform, suffix),
      close: async () => {
        await unlock();
        await pool.end();
      },
    };
  } catch (err) {
    await pool.end();
    throw err;
  }
}
