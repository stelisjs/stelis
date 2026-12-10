import { DEFAULT_STREAM } from "../core/eventsourcing/definitions/event.js";
import { ConcurrencyError } from "../core/eventsourcing/errors/event-errors.js";
import type {
  AppendResult,
  AppendToStream,
  EventLogStore,
  ReadOptions,
  SchemaVersionCount,
  StoredEventRow,
} from "../core/eventsourcing/ports/event-log-store.js";

function inStreamAndCorrelation(
  row: StoredEventRow,
  options: ReadOptions,
): boolean {
  if (options.streamId !== undefined && row.streamId !== options.streamId) {
    return false;
  }
  return (
    options.correlationId === undefined ||
    (row.metadata as { correlationId?: string }).correlationId ===
      options.correlationId
  );
}

export class MemoryStore implements EventLogStore {
  committed: StoredEventRow[] = [];
  next = 1;
  readonly #versions = new Map<string, number>();
  readonly #watchers = new Set<() => void>();

  append(batch: AppendToStream): Promise<AppendResult[]> {
    const streamId = batch.streamId ?? DEFAULT_STREAM;
    const versioned = streamId !== DEFAULT_STREAM;
    const current = this.#versions.get(streamId) ?? 0;
    const { expectedVersion } = batch;
    if (typeof expectedVersion === "number") {
      if (!versioned) {
        return Promise.reject(
          new TypeError(
            `Optimistic concurrency (expectedVersion) is not supported on the unversioned "${DEFAULT_STREAM}" stream.`,
          ),
        );
      }
      if (expectedVersion !== current) {
        return Promise.reject(
          new ConcurrencyError(streamId, expectedVersion, current),
        );
      }
    }
    const results = batch.events.map<AppendResult>((row, i) => {
      const globalPosition = this.next++;
      const version = versioned ? current + i + 1 : null;
      this.committed.push({
        globalPosition,
        streamId,
        version,
        kind: row.kind ?? "event",
        type: row.type,
        payload: row.payload,
        metadata: row.metadata,
        createdAt: new Date(),
        schemaVersion: row.schemaVersion ?? null,
      });
      return { position: globalPosition, version };
    });
    if (versioned) {
      this.#versions.set(streamId, current + batch.events.length);
    }
    for (const wake of this.#watchers) {
      wake();
    }
    return Promise.resolve(results);
  }

  async head(): Promise<number> {
    return this.committed.at(-1)?.globalPosition ?? 0;
  }

  watch(wake: () => void): () => void {
    this.#watchers.add(wake);
    return () => this.#watchers.delete(wake);
  }

  async readLast(type: string): Promise<StoredEventRow | undefined> {
    return this.committed.findLast(
      (row) => row.type === type && row.kind === "event",
    );
  }

  async countSchemaVersions(): Promise<SchemaVersionCount[]> {
    const counts = new Map<string, SchemaVersionCount>();
    for (const row of this.committed) {
      if (row.kind !== "event") {
        continue;
      }
      const schemaVersion = row.schemaVersion ?? 1;
      const key = JSON.stringify([row.type, schemaVersion]);
      const count = counts.get(key) ?? {
        type: row.type,
        schemaVersion,
        count: 0,
      };
      count.count += 1;
      counts.set(key, count);
    }
    return [...counts.values()].sort((a, b) => {
      if (a.type !== b.type) {
        return a.type < b.type ? -1 : 1;
      }
      return a.schemaVersion - b.schemaVersion;
    });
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

export const tick = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 0));
