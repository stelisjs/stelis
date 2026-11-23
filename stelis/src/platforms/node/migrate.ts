import {
  assertSingleStelisCopy,
  loadConfig,
} from "../../adapters/fs/load-config.js";
import {
  buildEventRegistry,
  type EventRegistry,
} from "../../core/eventsourcing/definitions/event.js";
import {
  migrateRow,
  migrationStamp,
  planMigration,
  type MigrationPlan,
  type MigrationReport,
} from "../../core/eventsourcing/services/migration.js";
import { ApiClientError } from "../../adapters/api-client/client.js";
import { tokenClient } from "./api-client.js";
import { stelisEvents } from "../../core/system/events/stelis-events.js";
import { logLocation, openToMigrate } from "./stores.js";

export type {
  MigrationFailure,
  MigrationPlan,
  MigrationReport,
  MigrationStep,
} from "../../core/eventsourcing/services/migration.js";

export interface MigrateOptions {
  dryRun?: boolean;
  now?: Date;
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
  const apiUrl = process.env.STELIS_API_URL;
  if (apiUrl) {
    return migrateThroughApi(apiUrl, options);
  }
  assertSingleStelisCopy(cwd);
  const { config, events: projectEvents } = await loadConfig(cwd);
  const registry: EventRegistry = new Map([
    ...buildEventRegistry(stelisEvents),
    ...projectEvents,
  ]);
  const log = await openToMigrate(logLocation(config.api, cwd));
  try {
    const plan = await planMigration(log.read(), registry);
    if (plan.failures.length > 0) {
      throw new MigrationFailed(plan);
    }
    if (options.dryRun || plan.steps.length === 0) {
      return { ...plan, copied: 0 };
    }
    const { archive, copied } = await log.rewrite(
      (row) => migrateRow(row, registry),
      migrationStamp(options.now ?? new Date()),
    );
    return { ...plan, archive, copied };
  } finally {
    await log.close();
  }
}

async function migrateThroughApi(
  url: string,
  options: MigrateOptions,
): Promise<MigrationReport> {
  const client = tokenClient(url, "`stelis migrate`");
  let report: MigrationReport;
  try {
    report = await client.request<MigrationReport>("POST", "/store/migrate", {
      body: { dryRun: options.dryRun ?? false },
    });
  } catch (err) {
    if (err instanceof ApiClientError && err.status === 404) {
      throw new ApiClientError(
        `The API at ${url} does not migrate its log. Stop it, then run \`stelis migrate\` without STELIS_API_URL where the log is.`,
        { status: 404 },
      );
    }
    throw err;
  }
  if (report.failures.length > 0) {
    throw new MigrationFailed(report);
  }
  return report;
}
