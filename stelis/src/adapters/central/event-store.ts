import { DEFAULT_STREAM } from "../../core/eventsourcing/definitions/event.js";
import { ConcurrencyError } from "../../core/eventsourcing/errors/event-errors.js";
import type {
  AppendResult,
  AppendToStream,
  EventLogStore,
  ReadOptions,
  SchemaVersionCount,
  StoredEventRow,
} from "../../core/eventsourcing/ports/event-log-store.js";
import { CentralApiError, type CentralHttp } from "./http.js";

const DEFAULT_BATCH_SIZE = 500;

type WireEventRow = Omit<StoredEventRow, "createdAt"> & { createdAt: string };

interface Conflict {
  streamId: string;
  expectedVersion: number;
  actualVersion: number;
}

function storedRow(row: WireEventRow): StoredEventRow {
  return { ...row, createdAt: new Date(row.createdAt) };
}

export interface CentralEventStoreOptions {
  batchSize?: number;
}

export class CentralEventStore implements EventLogStore {
  readonly #http: CentralHttp;
  readonly #batchSize: number;

  constructor(http: CentralHttp, options: CentralEventStoreOptions = {}) {
    this.#http = http;
    this.#batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
  }

  async append(batch: AppendToStream): Promise<AppendResult[]> {
    if (batch.events.length === 0) {
      return [];
    }
    if (
      (batch.streamId ?? DEFAULT_STREAM) === DEFAULT_STREAM &&
      typeof batch.expectedVersion === "number"
    ) {
      throw new TypeError(
        `Optimistic concurrency (expectedVersion) is not supported on the unversioned "${DEFAULT_STREAM}" stream.`,
      );
    }
    try {
      return await this.#http.request<AppendResult[]>("POST", "/store/append", { body: batch });
    } catch (err) {
      if (err instanceof CentralApiError && err.status === 409) {
        const { streamId, expectedVersion, actualVersion } = err.body as Conflict;
        throw new ConcurrencyError(streamId, expectedVersion, actualVersion);
      }
      throw err;
    }
  }

  async *read(options: ReadOptions = {}): AsyncGenerator<StoredEventRow> {
    const { types, kinds, streamId, correlationId } = options;
    if (types?.length === 0 || kinds?.length === 0) {
      return;
    }
    const limit = options.batchSize ?? this.#batchSize;
    let from = options.fromPosition ?? 0;
    while (true) {
      const rows = await this.#http.request<WireEventRow[]>("GET", "/store/events", {
        query: { from, kinds, types, streamId, correlationId, limit },
      });
      for (const row of rows) {
        yield storedRow(row);
      }
      if (rows.length < limit) {
        return;
      }
      from = rows.at(-1)!.globalPosition;
    }
  }

  async readLast(type: string): Promise<StoredEventRow | undefined> {
    const row = await this.#http.request<WireEventRow | null>("GET", "/store/last", {
      query: { type },
    });
    return row === null || row === undefined ? undefined : storedRow(row);
  }

  async head(): Promise<number> {
    const { position } = await this.#http.request<{ position: number }>("GET", "/store/head");
    return position;
  }

  watch(wake: () => void): () => void {
    return this.#http.follow("/store/watch", { opened: wake, message: wake });
  }

  countSchemaVersions(): Promise<SchemaVersionCount[]> {
    return this.#http.request<SchemaVersionCount[]>("GET", "/store/schema-versions");
  }
}
