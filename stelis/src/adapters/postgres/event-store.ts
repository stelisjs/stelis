import { Client, type Pool } from "pg";
import { DEFAULT_STREAM, type EventKind } from "../../core/events/event.js";
import {
  AppendConflictError,
  ConcurrencyError,
  type AppendResult,
  type AppendToStream,
  type EventLogStore,
  type ExpectedVersion,
  type NewEventRow,
  type ReadOptions,
  type StoredEventRow,
} from "../../core/events/ports.js";
import { assertSafeIdentifier } from "./sql.js";

interface DatabaseEventRow {
  global_position: string;
  stream_id: string;
  version: string | null;
  kind: EventKind;
  type: string;
  payload: unknown;
  metadata: unknown;
  created_at: Date;
}

type Queryable = Pick<Pool, "query">;

function storedRow(row: DatabaseEventRow): StoredEventRow {
  return {
    globalPosition: Number(row.global_position),
    streamId: row.stream_id,
    version: row.version === null ? null : Number(row.version),
    kind: row.kind,
    type: row.type,
    payload: row.payload,
    metadata: row.metadata,
    createdAt: row.created_at,
  };
}

const PG_UNIQUE_VIOLATION = "23505";

const MAX_ANY_ATTEMPTS = 10;

const WATCH_FALLBACK_MS = 2_000;
const RECONNECT_MS = 1_000;

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === PG_UNIQUE_VIOLATION
  );
}

function pushReadFilter(
  params: unknown[],
  { types, kinds, streamId, correlationId }: ReadOptions,
): string {
  let filter = "";
  if (types && types.length > 0) {
    params.push(types);
    filter += ` and type = any($${params.length})`;
  }
  if (kinds && kinds.length > 0) {
    params.push(kinds);
    filter += ` and kind = any($${params.length})`;
  }
  if (streamId !== undefined) {
    params.push(streamId);
    filter += ` and stream_id = $${params.length}`;
  }
  if (correlationId !== undefined) {
    params.push(correlationId);
    filter += ` and metadata ->> 'correlationId' = $${params.length}`;
  }
  return filter;
}

export interface EventStoreOptions {
  schema?: string;
  batchSize?: number;
}

const DEFAULT_BATCH_SIZE = 500;

function assertPositiveBatchSize(batchSize: number): void {
  if (!Number.isInteger(batchSize) || batchSize < 1) {
    throw new Error(`batchSize must be a positive integer, got ${batchSize}.`);
  }
}

function pushRowParams(params: unknown[], row: NewEventRow): string {
  const i = params.length;
  params.push(
    row.kind ?? "event",
    row.type,
    JSON.stringify(row.payload),
    JSON.stringify(row.metadata),
  );
  return `$${i + 1}, $${i + 2}, $${i + 3}::jsonb, $${i + 4}::jsonb`;
}

export class EventStore implements EventLogStore {
  readonly #pool: Pool;
  #queryable: Queryable;
  #seeding = false;
  readonly #schema: string;
  readonly #batchSize: number;
  readonly #table: string;
  readonly #channel: string;

  constructor(pool: Pool, options: EventStoreOptions = {}) {
    this.#pool = pool;
    this.#queryable = pool;
    this.#schema = options.schema ?? "public";
    this.#batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
    assertSafeIdentifier(this.#schema);
    assertPositiveBatchSize(this.#batchSize);
    this.#table = `"${this.#schema}"."events"`;
    this.#channel = `stelis_events_${this.#schema}`;
  }

  async ensureSchema(): Promise<void> {
    await this.#queryable.query(`create schema if not exists "${this.#schema}"`);
    await this.#queryable.query(`
      create table if not exists ${this.#table} (
        global_position bigserial primary key,
        stream_id text not null default '$all',
        version bigint,
        kind text not null default 'event',
        type text not null,
        payload jsonb not null,
        metadata jsonb not null,
        created_at timestamptz not null default now(),
        unique (stream_id, version)
      )
    `);
    await this.#queryable.query(
      `alter table ${this.#table} add column if not exists kind text not null default 'event'`,
    );
    await this.#queryable.query(
      `create index if not exists events_type_position_idx
       on ${this.#table} (type, global_position) where kind = 'event'`,
    );
    await this.#queryable.query(
      `create index if not exists events_correlation_position_idx
       on ${this.#table} ((metadata ->> 'correlationId'), global_position)`,
    );
  }

  async seedIfEmpty(seed: (store: EventStore) => Promise<void>): Promise<void> {
    const client = await this.#pool.connect();
    try {
      await client.query("begin");
      await client.query(`lock table ${this.#table} in share row exclusive mode`);
      const existing = await client.query(`select 1 from ${this.#table} limit 1`);
      if (existing.rows.length === 0) {
        const store = new EventStore(this.#pool, {
          schema: this.#schema,
          batchSize: this.#batchSize,
        });
        store.#queryable = client;
        store.#seeding = true;
        await seed(store);
      }
      await client.query("commit");
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
  }

  async readLast(type: string): Promise<StoredEventRow | undefined> {
    const result = await this.#queryable.query<DatabaseEventRow>(
      `select global_position, stream_id, version, kind, type, payload, metadata, created_at
       from ${this.#table}
       where type = $1 and kind = 'event'
       order by global_position desc
       limit 1`,
      [type],
    );
    const row = result.rows[0];
    return row === undefined ? undefined : storedRow(row);
  }

  async head(): Promise<number> {
    const result = await this.#queryable.query<{ head: string }>(
      `select coalesce(max(global_position), 0) as head from ${this.#table}`,
    );
    return Number(result.rows[0]!.head);
  }

  watch(wake: () => void): () => void {
    let stopped = false;
    let client: Client | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const fallback = setInterval(wake, WATCH_FALLBACK_MS);
    const connect = async (): Promise<void> => {
      const next = new Client(this.#pool.options);
      const lost = () => {
        if (client !== next) {
          return;
        }
        client = undefined;
        void next.end().catch(() => {});
        if (!stopped) {
          retry = setTimeout(() => void connect(), RECONNECT_MS);
        }
      };
      next.on("error", lost);
      next.on("end", lost);
      next.on("notification", () => wake());
      client = next;
      try {
        await next.connect();
        await next.query(`listen "${this.#channel}"`);
        wake();
      } catch {
        lost();
      }
    };
    void connect();
    return () => {
      stopped = true;
      clearInterval(fallback);
      clearTimeout(retry);
      const open = client;
      client = undefined;
      void open?.end().catch(() => {});
    };
  }

  async append(batch: AppendToStream): Promise<AppendResult[]> {
    const { events } = batch;
    if (events.length === 0) {
      return [];
    }

    const streamId = batch.streamId ?? DEFAULT_STREAM;
    const expectedVersion = batch.expectedVersion ?? "any";

    if (streamId === DEFAULT_STREAM) {
      if (typeof expectedVersion === "number") {
        throw new TypeError(
          `Optimistic concurrency (expectedVersion) is not supported on the unversioned "${DEFAULT_STREAM}" stream.`,
        );
      }
      return this.#ordered((queryable) => this.#appendUnversioned(queryable, events));
    }
    return this.#appendVersioned(streamId, expectedVersion, events);
  }

  async #ordered<T>(work: (queryable: Queryable) => Promise<T>): Promise<T> {
    if (this.#seeding) {
      return work(this.#queryable);
    }
    const client = await this.#pool.connect();
    try {
      await client.query("begin");
      await client.query("select pg_advisory_xact_lock(hashtext($1))", [this.#channel]);
      const result = await work(client);
      await client.query("select pg_notify($1, '')", [this.#channel]);
      await client.query("commit");
      return result;
    } catch (err) {
      await client.query("rollback").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  async #appendUnversioned(queryable: Queryable, events: NewEventRow[]): Promise<AppendResult[]> {
    const values: string[] = [];
    const params: unknown[] = [];
    for (const row of events) {
      values.push(`(${pushRowParams(params, row)})`);
    }

    const result = await queryable.query<{ global_position: string }>(
      `insert into ${this.#table} (kind, type, payload, metadata)
       values ${values.join(", ")}
       returning global_position`,
      params,
    );
    return result.rows
      .map((r) => Number(r.global_position))
      .sort((a, b) => a - b)
      .map((position) => ({ position, version: null }));
  }

  async #appendVersioned(
    streamId: string,
    expectedVersion: ExpectedVersion,
    events: NewEventRow[],
  ): Promise<AppendResult[]> {
    const maxAttempts = expectedVersion === "any" ? MAX_ANY_ATTEMPTS : 1;
    let lastError: unknown;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        return await this.#ordered((queryable) =>
          this.#insertVersioned(queryable, streamId, expectedVersion, events),
        );
      } catch (err) {
        if (!isUniqueViolation(err)) {
          throw err;
        }
        if (expectedVersion === "any") {
          lastError = err;
          continue;
        }
        throw new ConcurrencyError(
          streamId,
          expectedVersion,
          await this.#streamVersion(this.#queryable, streamId),
        );
      }
    }

    throw new AppendConflictError(streamId, maxAttempts, { cause: lastError });
  }

  async #insertVersioned(
    queryable: Queryable,
    streamId: string,
    expectedVersion: ExpectedVersion,
    events: NewEventRow[],
  ): Promise<AppendResult[]> {
    const params: unknown[] = [streamId];
    const tuples: string[] = [];
    events.forEach((row, i) => {
      tuples.push(`(${i}, ${pushRowParams(params, row)})`);
    });

    let expectedVersionGate = "";
    if (typeof expectedVersion === "number") {
      params.push(expectedVersion);
      expectedVersionGate = `where coalesce((select max(version) from ${this.#table} where stream_id = $1), 0) = $${params.length}`;
    }

    const sql = `
      insert into ${this.#table} (stream_id, version, kind, type, payload, metadata)
      select
        $1,
        coalesce((select max(version) from ${this.#table} where stream_id = $1), 0)
          + row_number() over (order by t.ord),
        t.kind, t.type, t.payload, t.metadata
      from (values ${tuples.join(", ")}) as t(ord, kind, type, payload, metadata)
      ${expectedVersionGate}
      returning global_position, version`;

    const result = await queryable.query<{
      global_position: string;
      version: string;
    }>(sql, params);

    if (result.rows.length === 0 && typeof expectedVersion === "number") {
      throw new ConcurrencyError(
        streamId,
        expectedVersion,
        await this.#streamVersion(queryable, streamId),
      );
    }

    return result.rows
      .map((r) => ({
        position: Number(r.global_position),
        version: Number(r.version),
      }))
      .sort((a, b) => a.version - b.version);
  }

  async #streamVersion(queryable: Queryable, streamId: string): Promise<number> {
    const result = await queryable.query<{ version: string }>(
      `select coalesce(max(version), 0) as version from ${this.#table} where stream_id = $1`,
      [streamId],
    );
    return Number(result.rows[0]!.version);
  }

  async *read(options: ReadOptions = {}): AsyncGenerator<StoredEventRow> {
    const batchSize = options.batchSize ?? this.#batchSize;
    assertPositiveBatchSize(batchSize);
    const { types, kinds, streamId, correlationId } = options;
    const filtersMatchNothing = types?.length === 0 || kinds?.length === 0;
    if (filtersMatchNothing) {
      return;
    }
    let after = options.fromPosition ?? 0;

    while (true) {
      const params: unknown[] = [after];
      const filter = pushReadFilter(params, { types, kinds, streamId, correlationId });
      params.push(batchSize);

      const result = await this.#queryable.query<DatabaseEventRow>(
        `select global_position, stream_id, version, kind, type, payload, metadata, created_at
         from ${this.#table}
         where global_position > $1${filter}
         order by global_position
         limit $${params.length}`,
        params,
      );

      for (const row of result.rows) {
        yield storedRow(row);
      }

      if (result.rows.length === 0) {
        return;
      }
      if (result.rows.length < batchSize) {
        return;
      }
      after = Number(result.rows[result.rows.length - 1]!.global_position);
    }
  }

  async close(): Promise<void> {
    await this.#pool.end();
  }
}
