// Postgres persistence for the append-only log: the schema, the append (with
// optimistic concurrency per stream) and the ordered read. Knows nothing of
// envelopes or event definitions; it stores the rows it is handed.

import type { Pool } from "pg";
import { DEFAULT_STREAM, type EventKind } from "./event.js";
import { assertSafeIdentifier } from "./sql.js";

// A row ready to append: the store stamps no envelope fields;
// it persists exactly what it is given.
export interface NewEventRow {
  kind?: EventKind;
  type: string;
  payload: unknown;
  metadata: unknown;
}

// The version a writer expects a stream to be at, for optimistic concurrency:
// a number N means "the stream's last event is version N" (0 = the stream is
// empty); "any" skips the check. New events are assigned N+1, N+2, …
export type ExpectedVersion = number | "any";

// A batch to append, all to one stream. Omitting `streamId` targets the default
// `$all` stream, which is unversioned (no concurrency check).
export interface AppendToStream {
  streamId?: string;
  expectedVersion?: ExpectedVersion;
  events: NewEventRow[];
}

export interface AppendResult {
  position: number;
  // Null on the unversioned `$all` stream; otherwise the assigned 1-based version.
  version: number | null;
}

export interface StoredEventRow {
  globalPosition: number;
  streamId: string;
  version: number | null;
  kind: EventKind;
  type: string;
  payload: unknown;
  metadata: unknown;
  createdAt: Date;
}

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

// Raised when an append's expected version doesn't match the stream's actual
// version, because a concurrent writer got there first.
export class ConcurrencyError extends Error {
  readonly streamId: string;
  readonly expectedVersion: number;
  readonly actualVersion: number;

  constructor(streamId: string, expectedVersion: number, actualVersion: number) {
    super(
      `Concurrency conflict on stream "${streamId}": expected version ${expectedVersion}, but it is at ${actualVersion}.`,
    );
    this.name = "ConcurrencyError";
    this.streamId = streamId;
    this.expectedVersion = expectedVersion;
    this.actualVersion = actualVersion;
  }
}

// Raised when an "any"-version append keeps losing the version race to
// concurrent writers and exhausts its retry bound. Distinct from a stale
// expected-version conflict: the stream is simply too contended to settle.
export class AppendConflictError extends Error {
  readonly streamId: string;
  readonly attempts: number;

  constructor(streamId: string, attempts: number, options?: { cause?: unknown }) {
    super(
      `Append to stream "${streamId}" gave up after ${attempts} attempts due to sustained contention.`,
      options,
    );
    this.name = "AppendConflictError";
    this.streamId = streamId;
    this.attempts = attempts;
  }
}

const PG_UNIQUE_VIOLATION = "23505";

// A version race lost by an "any" writer is retried rather than surfaced; the
// bound guards against a pathological hot stream never settling.
const MAX_ANY_ATTEMPTS = 10;

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code?: unknown }).code === PG_UNIQUE_VIOLATION
  );
}

export interface ReadOptions {
  fromPosition?: number;
  kinds?: EventKind[];
  types?: string[];
  streamId?: string;
  streamIdPrefix?: string;
  batchSize?: number;
}

export interface EventStoreOptions {
  // Postgres schema the `events` table lives in. Lets tests isolate on a fresh
  // schema; defaults to `public`.
  schema?: string;
  batchSize?: number;
}

const DEFAULT_BATCH_SIZE = 500;

function assertPositiveBatchSize(batchSize: number): void {
  if (!Number.isInteger(batchSize) || batchSize < 1) {
    throw new Error(`batchSize must be a positive integer, got ${batchSize}.`);
  }
}

// Appends a row's (kind, type, payload, metadata) to `params`, JSON-encoding the
// payload and metadata, and returns their positional placeholders.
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

export class EventStore {
  readonly #pool: Pool;
  #queryable: Pick<Pool, "query">;
  readonly #schema: string;
  readonly #batchSize: number;
  readonly #table: string;

  constructor(pool: Pool, options: EventStoreOptions = {}) {
    this.#pool = pool;
    this.#queryable = pool;
    this.#schema = options.schema ?? "public";
    this.#batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
    assertSafeIdentifier(this.#schema);
    assertPositiveBatchSize(this.#batchSize);
    this.#table = `"${this.#schema}"."events"`;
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
  }

  async seedIfEmpty(seed: (store: EventStore) => Promise<void>): Promise<void> {
    const client = await this.#pool.connect();
    try {
      await client.query("begin");
      // Block appends until the emptiness check and all initial writes commit together.
      await client.query(`lock table ${this.#table} in share row exclusive mode`);
      const existing = await client.query(`select 1 from ${this.#table} limit 1`);
      if (existing.rows.length === 0) {
        const store = new EventStore(this.#pool, {
          schema: this.#schema,
          batchSize: this.#batchSize,
        });
        store.#queryable = client;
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

  // The event with the greatest log position for this type, across all streams.
  // Commands are excluded, even when they share the type's name.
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

  // Appends a batch to one stream atomically, in argument order. On a versioned
  // stream the expected version is enforced (see ConcurrencyError); the default
  // `$all` stream is unversioned. A failing row discards the whole batch.
  async append(batch: AppendToStream): Promise<AppendResult[]> {
    const { events } = batch;
    if (events.length === 0) return [];

    const streamId = batch.streamId ?? DEFAULT_STREAM;
    const expectedVersion = batch.expectedVersion ?? "any";

    if (streamId === DEFAULT_STREAM) {
      if (typeof expectedVersion === "number") {
        throw new TypeError(
          `Optimistic concurrency (expectedVersion) is not supported on the unversioned "${DEFAULT_STREAM}" stream.`,
        );
      }
      return this.#appendUnversioned(events);
    }
    return this.#appendVersioned(streamId, expectedVersion, events);
  }

  async #appendUnversioned(events: NewEventRow[]): Promise<AppendResult[]> {
    const values: string[] = [];
    const params: unknown[] = [];
    for (const row of events) {
      values.push(`(${pushRowParams(params, row)})`);
    }

    // A single statement is its own transaction, so the whole batch lands or
    // none of it does without an explicit begin/commit.
    const result = await this.#queryable.query<{ global_position: string }>(
      `insert into ${this.#table} (kind, type, payload, metadata)
       values ${values.join(", ")}
       returning global_position`,
      params,
    );
    // Sequence values are assigned in row-evaluation order, so sorting makes
    // the argument-order mapping independent of RETURNING's row order.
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
      // The batch rows carry an ordinal so versions are assigned in argument
      // order regardless of how the row source is scanned.
      const params: unknown[] = [streamId];
      const tuples: string[] = [];
      events.forEach((row, i) => {
        tuples.push(`(${i}, ${pushRowParams(params, row)})`);
      });

      // For a numeric expectation, gate the whole insert on the stream still
      // being at that version; a mismatch inserts nothing.
      let gate = "";
      if (typeof expectedVersion === "number") {
        params.push(expectedVersion);
        gate = `where coalesce((select max(version) from ${this.#table} where stream_id = $1), 0) = $${params.length}`;
      }

      // The version is derived from the stream's current max inside the insert,
      // so the read and the write share one statement's snapshot and cost a
      // single round trip. The unique (stream_id, version) index is the actual
      // concurrency guard: two writers reading the same max collide on it.
      const sql = `
        insert into ${this.#table} (stream_id, version, kind, type, payload, metadata)
        select
          $1,
          coalesce((select max(version) from ${this.#table} where stream_id = $1), 0)
            + row_number() over (order by t.ord),
          t.kind, t.type, t.payload, t.metadata
        from (values ${tuples.join(", ")}) as t(ord, kind, type, payload, metadata)
        ${gate}
        returning global_position, version`;

      try {
        const result = await this.#queryable.query<{
          global_position: string;
          version: string;
        }>(sql, params);

        if (result.rows.length === 0 && typeof expectedVersion === "number") {
          throw new ConcurrencyError(
            streamId,
            expectedVersion,
            await this.#streamVersion(this.#queryable, streamId),
          );
        }

        // Versions are assigned in argument order, so sorting by version restores
        // it independent of RETURNING's row order.
        return result.rows
          .map((r) => ({
            position: Number(r.global_position),
            version: Number(r.version),
          }))
          .sort((a, b) => a.version - b.version);
      } catch (err) {
        if (err instanceof ConcurrencyError) throw err;
        if (isUniqueViolation(err)) {
          // A concurrent writer took the versions we assigned. An "any" writer
          // retries against the advanced version; a versioned writer's
          // expectation is now stale, so it's a genuine conflict.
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
        throw err;
      }
    }

    throw new AppendConflictError(streamId, maxAttempts, { cause: lastError });
  }

  async #streamVersion(queryable: Pick<Pool, "query">, streamId: string): Promise<number> {
    const result = await queryable.query<{ version: string }>(
      `select coalesce(max(version), 0) as version from ${this.#table} where stream_id = $1`,
      [streamId],
    );
    return Number(result.rows[0]!.version);
  }

  // Reads settled events; a reader paging concurrently with in-flight appends
  // can skip a position that commits after a later one was already observed
  // (the bigserial-gap problem). Fine for reads over quiescent data.
  async *read(options: ReadOptions = {}): AsyncGenerator<StoredEventRow> {
    const batchSize = options.batchSize ?? this.#batchSize;
    assertPositiveBatchSize(batchSize);
    const { types, kinds, streamId, streamIdPrefix } = options;
    if (streamId !== undefined && streamIdPrefix !== undefined) {
      throw new TypeError("read accepts either streamId or streamIdPrefix, not both.");
    }
    // An empty filter list matches nothing, mirroring `IN ()` semantics.
    if (types && types.length === 0) return;
    if (kinds && kinds.length === 0) return;
    let after = options.fromPosition ?? 0;

    while (true) {
      const params: unknown[] = [after];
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
      if (streamIdPrefix !== undefined) {
        params.push(
          `${streamIdPrefix.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_")}%`,
        );
        filter += ` and stream_id like $${params.length} escape '\\'`;
      }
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

      if (result.rows.length === 0) return;
      if (result.rows.length < batchSize) return;
      after = Number(result.rows[result.rows.length - 1]!.global_position);
    }
  }

  async close(): Promise<void> {
    await this.#pool.end();
  }
}
