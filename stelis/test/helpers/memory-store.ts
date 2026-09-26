import type { EventLogStore } from "../../src/event-store/event-log.js";
import { DEFAULT_STREAM } from "../../src/event-store/event.js";
import type {
  AppendResult,
  AppendToStream,
  ReadOptions,
  StoredEventRow,
} from "../../src/event-store/event-store.js";

// Replays committed rows in memory so a real EventLog (and TaskBoard) can be
// exercised end to end without a database. Growing `committed` mid-iteration is
// visible to an in-progress `read`, which lets tests deterministically interleave
// a live append with an in-progress replay.
export class MemoryStore implements EventLogStore {
  committed: StoredEventRow[] = [];
  next = 1;

  append(batch: AppendToStream): Promise<AppendResult[]> {
    const results = batch.events.map<AppendResult>((row) => {
      const globalPosition = this.next++;
      this.committed.push({
        globalPosition,
        streamId: batch.streamId ?? DEFAULT_STREAM,
        version: null,
        kind: row.kind ?? "event",
        type: row.type,
        payload: row.payload,
        metadata: row.metadata,
        createdAt: new Date(),
      });
      return { position: globalPosition, version: null };
    });
    return Promise.resolve(results);
  }

  async readLast(type: string): Promise<StoredEventRow | undefined> {
    return this.committed.findLast((row) => row.type === type && row.kind === "event");
  }

  async *read(options: ReadOptions = {}): AsyncGenerator<StoredEventRow> {
    const from = options.fromPosition ?? 0;
    const types = options.types ? new Set(options.types) : undefined;
    const kinds = options.kinds ? new Set(options.kinds) : undefined;
    for (const row of this.committed) {
      if (row.globalPosition <= from) continue;
      if (types && !types.has(row.type)) continue;
      if (kinds && !kinds.has(row.kind)) continue;
      if (options.streamId !== undefined && row.streamId !== options.streamId) continue;
      if (
        options.correlationId !== undefined &&
        (row.metadata as { correlationId?: string }).correlationId !== options.correlationId
      )
        continue;
      yield row;
    }
  }
}

// Lets events fanned out by `append` drain into asynchronous consumers (a live
// subscription, a board's live tail) before assertions.
export const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
