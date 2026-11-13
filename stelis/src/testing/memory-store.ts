import { DEFAULT_STREAM } from "../core/events/event.js";
import type {
  AppendResult,
  AppendToStream,
  EventLogStore,
  ReadOptions,
  StoredEventRow,
} from "../core/events/ports.js";

function inStreamAndCorrelation(row: StoredEventRow, options: ReadOptions): boolean {
  if (options.streamId !== undefined && row.streamId !== options.streamId) {
    return false;
  }
  return (
    options.correlationId === undefined ||
    (row.metadata as { correlationId?: string }).correlationId === options.correlationId
  );
}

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
      if (row.globalPosition <= from) {
        continue;
      }
      if (types && !types.has(row.type)) {
        continue;
      }
      if (kinds && !kinds.has(row.kind)) {
        continue;
      }
      if (!inStreamAndCorrelation(row, options)) {
        continue;
      }
      yield row;
    }
  }
}

export const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
