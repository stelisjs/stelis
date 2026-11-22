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
import { ApiClientError, type ApiClient } from "./client.js";
import type { MachineSocket } from "./machine-socket.js";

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

export interface ApiEventStoreOptions {
  batchSize?: number;
  socket?: Pick<MachineSocket, "watch">;
}

export class ApiEventStore implements EventLogStore {
  readonly #client: ApiClient;
  readonly #batchSize: number;
  readonly #socket: Pick<MachineSocket, "watch"> | undefined;

  constructor(client: ApiClient, options: ApiEventStoreOptions = {}) {
    this.#client = client;
    this.#batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
    this.#socket = options.socket;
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
      return await this.#client.request<AppendResult[]>(
        "POST",
        "/store/append",
        { body: batch },
      );
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 409) {
        const { streamId, expectedVersion, actualVersion } = (
          err.body as { error: { details: Conflict } }
        ).error.details;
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
      const rows = await this.#client.request<WireEventRow[]>(
        "GET",
        "/store/events",
        {
          query: { from, kinds, types, streamId, correlationId, limit },
        },
      );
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
    const row = await this.#client.request<WireEventRow | null>(
      "GET",
      "/store/last",
      {
        query: { type },
      },
    );
    return row === null || row === undefined ? undefined : storedRow(row);
  }

  async head(): Promise<number> {
    const { position } = await this.#client.request<{ position: number }>(
      "GET",
      "/store/head",
    );
    return position;
  }

  watch(wake: () => void): () => void {
    if (this.#socket === undefined) {
      throw new TypeError("Watching the API's log needs the machine's socket.");
    }
    return this.#socket.watch(wake);
  }

  countSchemaVersions(): Promise<SchemaVersionCount[]> {
    return this.#client.request<SchemaVersionCount[]>(
      "GET",
      "/store/schema-versions",
    );
  }
}
