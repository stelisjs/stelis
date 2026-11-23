import type { SqliteEventStore } from "../adapters/sqlite/event-store.js";
import type { EventRegistry } from "../core/eventsourcing/definitions/event.js";
import {
  migrateRow,
  migrationStamp,
  planMigration,
  type MigrationReport,
} from "../core/eventsourcing/services/migration.js";

export async function migrateLog(
  store: SqliteEventStore,
  events: EventRegistry,
  dryRun: boolean,
): Promise<MigrationReport> {
  const resume = store.pauseAppends(
    "The log is being migrated. Send it again once the migration ends.",
  );
  try {
    const plan = await planMigration(store.read(), events);
    if (dryRun || plan.failures.length > 0 || plan.steps.length === 0) {
      return { ...plan, copied: 0 };
    }
    const { archive, copied } = store.rewrite(
      (row) => migrateRow(row, events),
      migrationStamp(new Date()),
    );
    return { ...plan, archive, copied };
  } finally {
    resume();
  }
}
