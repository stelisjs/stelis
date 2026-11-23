import type { StoredEventRow } from "../../core/eventsourcing/ports/event-log-store.js";
import { LogCopyFailed } from "./log-copy-failed.js";
import {
  dbLocation,
  describeLog,
  openToCopy,
  type CopyableLog,
  type LogLocation,
} from "./stores.js";

export { LogCopyFailed } from "./log-copy-failed.js";

export interface CopyReport {
  entries: number;
  runLogs: number;
}

const BATCH_SIZE = 500;

export async function copyLog(
  from: string,
  to: string,
  cwd = process.cwd(),
): Promise<CopyReport> {
  const source = dbLocation(from, cwd);
  const target = dbLocation(to, cwd);
  if (sameLog(source, target)) {
    throw new LogCopyFailed("--from and --to name the same log.");
  }
  const reading = await openToCopy(source, "source");
  try {
    const writing = await openToCopy(target, "target");
    try {
      if (!(await writing.isEmpty())) {
        throw new LogCopyFailed(
          `${describeLog(target)} already holds a log. Copy into an empty one.`,
        );
      }
      const entries = await copyEntries(reading, writing);
      const runLogs = await copyRunLogs(reading, writing);
      await compare(reading, writing, describeLog(target));
      return { entries, runLogs };
    } finally {
      await writing.close();
    }
  } finally {
    await reading.close();
  }
}

function sameLog(a: LogLocation, b: LogLocation): boolean {
  return a.kind === "sqlite"
    ? b.kind === "sqlite" && a.file === b.file
    : b.kind === "postgres" && a.url === b.url;
}

async function copyEntries(
  source: CopyableLog,
  target: CopyableLog,
): Promise<number> {
  let copied = 0;
  let batch: StoredEventRow[] = [];
  for await (const row of source.readEvents()) {
    batch.push(row);
    if (batch.length === BATCH_SIZE) {
      await target.writeEvents(batch);
      copied += batch.length;
      batch = [];
    }
  }
  await target.writeEvents(batch);
  return copied + batch.length;
}

async function copyRunLogs(
  source: CopyableLog,
  target: CopyableLog,
): Promise<number> {
  const runs = new Set<string>();
  let after = "0";
  while (true) {
    const { entries, hasMore } = await source.readRunLogs(after);
    await target.writeRunLogs(entries);
    for (const entry of entries) {
      runs.add(entry.runId);
    }
    if (!hasMore) {
      return runs.size;
    }
    after = entries.at(-1)!.id;
  }
}

async function compare(
  source: CopyableLog,
  target: CopyableLog,
  shown: string,
): Promise<void> {
  const [sourceCount, sourceHead, targetCount, targetHead] = await Promise.all([
    source.count(),
    source.head(),
    target.count(),
    target.head(),
  ]);
  if (sourceCount !== targetCount || sourceHead !== targetHead) {
    throw new LogCopyFailed(
      `The copy at ${shown} holds ${targetCount} entries up to position ${targetHead}, ` +
        `but the source holds ${sourceCount} up to position ${sourceHead}. ` +
        `Delete the copy and run copy-log again.`,
    );
  }
}
