import { Pool } from "pg";
import type { LocalApi } from "../core/config/definitions/api.js";
import { EventStore } from "../adapters/postgres/event-store.js";
import { RunLogStore } from "../adapters/postgres/run-log-store.js";
import { PostgresSignals } from "../adapters/postgres/signals.js";
import { reachingPostgres } from "../adapters/postgres/sql.js";
import { LogInUse } from "./log-in-use.js";
import { seedProject } from "./seed.js";
import type { Stores } from "./stores.js";

export async function openPostgres(
  { db }: LocalApi,
  defer: (undo: () => void | Promise<void>) => void,
): Promise<Stores> {
  const pool = new Pool({ connectionString: db });
  defer(async () => await pool.end());
  const store = new EventStore(pool);
  const unlock = await reachingPostgres(db, () => store.lock("shared"));
  if (unlock === undefined) {
    throw new LogInUse("`stelis migrate` is rewriting the event log. Start again once it ends.");
  }
  defer(unlock);
  await store.ensureSchema();
  const runLogs = new RunLogStore(pool);
  await reachingPostgres(db, () => runLogs.ensureSchema());
  return {
    store,
    runLogs,
    openSignals: (warn) => new PostgresSignals(pool, { warn }),
    seed: async (events, seedData) => {
      if (seedData.length > 0) {
        await seedProject({ store, events, seedData });
      }
    },
  };
}
