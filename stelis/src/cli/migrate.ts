import {
  migrate as migrateLog,
  MigrationFailed,
  type MigrationFailure,
  type MigrationReport,
} from "../platforms/node/migrate.js";
import { explained } from "./start.js";
import { CliError } from "./shared.js";

export interface MigrateOptions {
  dryRun?: boolean;
}

const LISTED_FAILURES = 20;

export async function migrate(
  options: MigrateOptions,
  cwd = process.cwd(),
): Promise<void> {
  let report: MigrationReport;
  try {
    report = await migrateLog(cwd, { dryRun: options.dryRun });
  } catch (err) {
    if (err instanceof MigrationFailed) {
      throw new CliError(failureMessage(err.plan.failures));
    }
    throw explained(err);
  }
  for (const line of reportLines(report, options.dryRun ?? false)) {
    console.log(line);
  }
}

export function reportLines(
  report: MigrationReport,
  dryRun: boolean,
): string[] {
  const width = Math.max(0, ...report.steps.map((step) => step.type.length));
  const lines = report.steps.map(
    ({ type, from, to, count }) =>
      `${type.padEnd(width)}  ${`v${from} → v${to}`.padEnd(8)}  ${count} ${plural(count)}`,
  );
  lines.push(`${report.current} ${plural(report.current)} already current`);
  if (dryRun) {
    lines.push("Dry run: nothing was written.");
  } else if (report.archive === undefined) {
    lines.push("Nothing to migrate.");
  } else {
    lines.push(
      `Copied ${report.copied} ${plural(report.copied)}. The previous log is kept as ${report.archive}.`,
    );
  }
  return lines;
}

function failureMessage(failures: readonly MigrationFailure[]): string {
  const listed = failures
    .slice(0, LISTED_FAILURES)
    .map(({ position, reason }) => `  position ${position}: ${reason}`);
  const rest = failures.length - listed.length;
  return [
    `${failures.length} ${plural(failures.length)} cannot be migrated, so the log is unchanged:`,
    ...listed,
    ...(rest > 0 ? [`  and ${rest} more`] : []),
  ].join("\n");
}

function plural(count: number): string {
  return count === 1 ? "event" : "events";
}
