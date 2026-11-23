import type { StoredEventRow } from "../../core/eventsourcing/ports/event-log-store.js";
import { LogCopyFailed } from "./log-copy-failed.js";
import { isApiUrl, openApiToCopy } from "./api-copy.js";
import {
  dbLocation,
  describeLog,
  openToCopy,
  type CopyableLog,
  type CopySide,
} from "./stores.js";

export { LogCopyFailed } from "./log-copy-failed.js";

export interface CopyReport {
  entries: number;
  runLogs: number;
}

const BATCH_SIZE = 500;

const BATCH_CHARS = 4 << 20;

export async function copyLog(
  from: string,
  to: string,
  cwd = process.cwd(),
): Promise<CopyReport> {
  const source = copyEnd(from, cwd);
  const target = copyEnd(to, cwd);
  if (source.key === target.key) {
    throw new LogCopyFailed("--from and --to name the same log.");
  }
  const reading = await source.open("source");
  try {
    const writing = await target.open("target");
    try {
      if (!(await writing.isEmpty())) {
        throw new LogCopyFailed(
          `${target.shown} already holds a log. Copy into an empty one.`,
        );
      }
      const entries = await copyEntries(reading, writing);
      const runLogs = await copyRunLogs(reading, writing);
      await compare(reading, writing, target.shown);
      return { entries, runLogs };
    } finally {
      await writing.close();
    }
  } finally {
    await reading.close();
  }
}

interface CopyEnd {
  shown: string;
  key: string;
  open(side: CopySide): Promise<CopyableLog>;
}

function copyEnd(db: string, cwd: string): CopyEnd {
  if (isApiUrl(db)) {
    return {
      shown: db,
      key: `api:${db.replace(/\/+$/, "")}`,
      open: async () => openApiToCopy(db),
    };
  }
  const location = dbLocation(db, cwd);
  return {
    shown: describeLog(location),
    key:
      location.kind === "sqlite"
        ? `sqlite:${location.file}`
        : `postgres:${location.url}`,
    open: (side) => openToCopy(location, side),
  };
}

async function copyEntries(
  source: CopyableLog,
  target: CopyableLog,
): Promise<number> {
  let copied = 0;
  let batch: StoredEventRow[] = [];
  let chars = 0;
  for await (const row of source.readEvents()) {
    const size = JSON.stringify(row).length;
    if (
      batch.length === BATCH_SIZE ||
      (batch.length > 0 && chars + size > BATCH_CHARS)
    ) {
      await target.writeEvents(batch);
      copied += batch.length;
      batch = [];
      chars = 0;
    }
    batch.push(row);
    chars += size;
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
    let start = 0;
    let chars = 0;
    for (const [index, entry] of entries.entries()) {
      if (index > start && chars + entry.chunk.length > BATCH_CHARS) {
        await target.writeRunLogs(entries.slice(start, index));
        start = index;
        chars = 0;
      }
      chars += entry.chunk.length;
    }
    await target.writeRunLogs(entries.slice(start));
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
