import type { EventRegistry } from "../definitions/event.js";
import type { StoredEventRow } from "../ports/event-log-store.js";
import { storedVersion, upcast } from "./upcast.js";
import { reason } from "../../../shared/reason.js";

export interface MigrationStep {
  type: string;
  from: number;
  to: number;
  count: number;
}

export interface MigrationFailure {
  position: number;
  reason: string;
}

export interface MigrationPlan {
  steps: MigrationStep[];
  current: number;
  failures: MigrationFailure[];
}

export interface MigrationReport extends MigrationPlan {
  archive?: string;
  copied: number;
}

export function migrationStamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `_${pad(date.getHours())}${pad(date.getMinutes())}`
  );
}

export function migrateRow(
  row: StoredEventRow,
  registry: EventRegistry,
): StoredEventRow {
  const def = row.kind === "event" ? registry.get(row.type) : undefined;
  if (def === undefined) {
    return row;
  }
  const from = storedVersion(row.schemaVersion);
  return {
    ...row,
    payload: upcast(def, row.payload, from),
    schemaVersion: def.version,
  };
}

export async function planMigration(
  rows: AsyncIterable<StoredEventRow>,
  registry: EventRegistry,
): Promise<MigrationPlan> {
  const steps = new Map<string, MigrationStep>();
  const failures: MigrationFailure[] = [];
  let current = 0;
  for await (const row of rows) {
    const def = row.kind === "event" ? registry.get(row.type) : undefined;
    const from = storedVersion(row.schemaVersion);
    if (def === undefined || from === def.version) {
      current++;
      continue;
    }
    try {
      migrateRow(row, registry);
    } catch (err) {
      failures.push({ position: row.globalPosition, reason: reason(err) });
      continue;
    }
    const key = `${row.type}\u0000${from}`;
    const step = steps.get(key) ?? {
      type: row.type,
      from,
      to: def.version,
      count: 0,
    };
    step.count++;
    steps.set(key, step);
  }
  return { steps: [...steps.values()], current, failures };
}
