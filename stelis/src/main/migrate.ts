import { Pool } from "pg";
import { assertSingleStelisCopy, loadConfig } from "../adapters/fs/load-config.js";
import { EventStore } from "../adapters/postgres/event-store.js";
import { reachingPostgres } from "../adapters/postgres/sql.js";
import { buildEventRegistry, type EventRegistry } from "../core/eventsourcing/definitions/event.js";
import {
  migrateRow,
  planMigration,
  type MigrationPlan,
} from "../core/eventsourcing/services/migration.js";
import { stelisEvents } from "../core/system/events/stelis-events.js";
import { ConfigError } from "../core/config/errors/config-errors.js";
import { LogInUse } from "./log-in-use.js";

export type {
  MigrationFailure,
  MigrationPlan,
  MigrationStep,
} from "../core/eventsourcing/services/migration.js";

export interface MigrateOptions {
  dryRun?: boolean;
  now?: Date;
}

export interface MigrationReport extends MigrationPlan {
  archive?: string;
  copied: number;
}

export class MigrationFailed extends Error {
  readonly plan: MigrationPlan;

  constructor(plan: MigrationPlan) {
    super(`${plan.failures.length} events cannot be migrated.`);
    this.name = "MigrationFailed";
    this.plan = plan;
  }
}

export async function migrate(
  cwd = process.cwd(),
  options: MigrateOptions = {},
): Promise<MigrationReport> {
  assertSingleStelisCopy(cwd);
  const { config, events: projectEvents } = await loadConfig(cwd);
  if (config.api.kind !== "local") {
    throw new ConfigError(
      "`stelis migrate` rewrites a Postgres log, so it needs `api: local(...)`.",
    );
  }
  const { db } = config.api;
  const registry: EventRegistry = new Map([...buildEventRegistry(stelisEvents), ...projectEvents]);
  const pool = new Pool({ connectionString: db });
  try {
    const store = new EventStore(pool);
    const unlock = await reachingPostgres(db, () => store.lock("exclusive"));
    if (unlock === undefined) {
      throw new LogInUse("`stelis start` is running against this database. Stop it, then migrate.");
    }
    try {
      await store.ensureSchema();
      const plan = await planMigration(store.read(), registry);
      if (plan.failures.length > 0) {
        throw new MigrationFailed(plan);
      }
      if (options.dryRun || plan.steps.length === 0) {
        return { ...plan, copied: 0 };
      }
      const { archive, copied } = await store.rewrite(
        (row) => migrateRow(row, registry),
        stamp(options.now ?? new Date()),
      );
      return { ...plan, archive, copied };
    } finally {
      await unlock();
    }
  } finally {
    await pool.end();
  }
}

function stamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `_${pad(date.getHours())}${pad(date.getMinutes())}`
  );
}
