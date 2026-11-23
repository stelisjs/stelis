import { Pool } from "pg";
import { EventStore } from "../../adapters/postgres/event-store.js";
import { RunLogStore } from "../../adapters/postgres/run-log-store.js";
import { reachingPostgres } from "../../adapters/postgres/sql.js";
import { MemorySignals } from "../../core/runs/services/memory-signals.js";
import { LogCopyFailed } from "./log-copy-failed.js";
import { LogInUse } from "./log-in-use.js";
import { seedProject } from "../../main/seed.js";
import {
  redactUrl,
  type CopyableLog,
  type CopySide,
  type MigratableLog,
  type Stores,
} from "./stores.js";

export async function openPostgres(
  url: string,
  defer: (undo: () => void | Promise<void>) => void,
): Promise<Stores> {
  const pool = new Pool({ connectionString: url });
  defer(async () => await pool.end());
  const store = new EventStore(pool);
  const unlock = await reachingPostgres(url, () => store.lock("shared"));
  if (unlock === undefined) {
    throw new LogInUse(
      "`stelis migrate` or `stelis copy-log` has the event log open. Start again once it ends.",
    );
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

export async function openPostgresToCopy(
  url: string,
  side: CopySide,
): Promise<CopyableLog> {
  const pool = new Pool({ connectionString: url });
  try {
    const store = new EventStore(pool);
    const runLogs = new RunLogStore(pool);
    const unlock = await reachingPostgres(url, () => store.lock("exclusive"));
    if (unlock === undefined) {
      throw new LogInUse(
        `\`stelis start\` is running against ${redactUrl(url)}. Stop it, then copy the log.`,
      );
    }
    try {
      if (side === "target") {
        await store.ensureSchema();
        await runLogs.ensureSchema();
      } else {
        const { rows } = await pool.query<{ events: string | null }>(
          "select to_regclass('public.events') as events",
        );
        if (rows[0]!.events === null) {
          throw new LogCopyFailed(`${redactUrl(url)} holds no event log.`);
        }
      }
    } catch (err) {
      await unlock();
      throw err;
    }
    return {
      readEvents: () => store.read(),
      readRunLogs: (after) => runLogs.entries({ after }),
      writeEvents: (rows) => store.writeRows(rows),
      writeRunLogs: (entries) => runLogs.writeRows(entries),
      isEmpty: async () =>
        (await store.head()) === 0 &&
        (await runLogs.entries()).entries.length === 0,
      count: () => store.count(),
      head: () => store.head(),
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

export async function openPostgresToMigrate(
  url: string,
): Promise<MigratableLog> {
  const pool = new Pool({ connectionString: url });
  try {
    const store = new EventStore(pool);
    const unlock = await reachingPostgres(url, () => store.lock("exclusive"));
    if (unlock === undefined) {
      throw new LogInUse(
        "`stelis start` is running against this database. Stop it, then migrate.",
      );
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
