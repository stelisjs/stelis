import type { Pool } from "pg";

// A row ready to append: the store stamps no envelope fields;
// it persists exactly what it is given.
export interface NewEventRow {
  type: string;
  payload: unknown;
  metadata: unknown;
}

export interface StoredEventRow {
  globalPosition: number;
  streamId: string;
  type: string;
  payload: unknown;
  metadata: unknown;
  createdAt: Date;
}

export interface ReadOptions {
  fromPosition?: number;
  types?: string[];
  batchSize?: number;
}

export interface EventStoreOptions {
  // Postgres schema the `events` table lives in. Lets tests isolate on a fresh
  // schema; defaults to `public`.
  schema?: string;
  batchSize?: number;
}

const DEFAULT_BATCH_SIZE = 500;

// Rejects anything that would need quoting beyond the identifier rules we rely on,
// so the schema name can be interpolated into DDL without an injection surface.
function assertSafeIdentifier(name: string): void {
  if (!/^[a-z_][a-z0-9_$]*$/i.test(name)) {
    throw new Error(`Unsafe SQL identifier: "${name}".`);
  }
}

function assertPositiveBatchSize(batchSize: number): void {
  if (!Number.isInteger(batchSize) || batchSize < 1) {
    throw new Error(`batchSize must be a positive integer, got ${batchSize}.`);
  }
}

export class EventStore {
  readonly #pool: Pool;
  readonly #schema: string;
  readonly #batchSize: number;
  readonly #table: string;

  constructor(pool: Pool, options: EventStoreOptions = {}) {
    this.#pool = pool;
    this.#schema = options.schema ?? "public";
    this.#batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
    assertSafeIdentifier(this.#schema);
    assertPositiveBatchSize(this.#batchSize);
    this.#table = `"${this.#schema}"."events"`;
  }

  async ensureSchema(): Promise<void> {
    await this.#pool.query(`create schema if not exists "${this.#schema}"`);
    await this.#pool.query(`
      create table if not exists ${this.#table} (
        global_position bigserial primary key,
        stream_id text not null default '$all',
        type text not null,
        payload jsonb not null,
        metadata jsonb not null,
        created_at timestamptz not null default now()
      )
    `);
  }

  // Inserts every row in one transaction, in argument order. Returns the assigned
  // global positions in the same order. Any failure rolls back the whole batch.
  async append(rows: NewEventRow[]): Promise<number[]> {
    if (rows.length === 0) return [];

    const values: string[] = [];
    const params: unknown[] = [];
    for (const row of rows) {
      const i = params.length;
      values.push(`($${i + 1}, $${i + 2}::jsonb, $${i + 3}::jsonb)`);
      params.push(
        row.type,
        JSON.stringify(row.payload),
        JSON.stringify(row.metadata),
      );
    }

    const client = await this.#pool.connect();
    try {
      await client.query("begin");
      const result = await client.query<{ global_position: string }>(
        `insert into ${this.#table} (type, payload, metadata)
         values ${values.join(", ")}
         returning global_position`,
        params,
      );
      await client.query("commit");
      // Sequence values are assigned in row-evaluation order, so sorting makes
      // the argument-order mapping independent of RETURNING's row order.
      return result.rows
        .map((r) => Number(r.global_position))
        .sort((a, b) => a - b);
    } catch (err) {
      try {
        await client.query("rollback");
      } catch {
        // Rollback can itself fail (e.g. the connection dropped mid-batch);
        // the original error is the one worth surfacing.
      }
      throw err;
    } finally {
      client.release();
    }
  }

  // Reads settled events; a reader paging concurrently with in-flight appends
  // can skip a position that commits after a later one was already observed
  // (the bigserial-gap problem). Fine for reads over quiescent data.
  async *read(options: ReadOptions = {}): AsyncGenerator<StoredEventRow> {
    const batchSize = options.batchSize ?? this.#batchSize;
    assertPositiveBatchSize(batchSize);
    const types = options.types;
    // An empty filter list matches nothing, mirroring `IN ()` semantics.
    if (types && types.length === 0) return;
    let after = options.fromPosition ?? 0;

    while (true) {
      const params: unknown[] = [after];
      let typeFilter = "";
      if (types && types.length > 0) {
        params.push(types);
        typeFilter = `and type = any($${params.length})`;
      }
      params.push(batchSize);

      const result = await this.#pool.query<{
        global_position: string;
        stream_id: string;
        type: string;
        payload: unknown;
        metadata: unknown;
        created_at: Date;
      }>(
        `select global_position, stream_id, type, payload, metadata, created_at
         from ${this.#table}
         where global_position > $1 ${typeFilter}
         order by global_position
         limit $${params.length}`,
        params,
      );

      for (const row of result.rows) {
        yield {
          globalPosition: Number(row.global_position),
          streamId: row.stream_id,
          type: row.type,
          payload: row.payload,
          metadata: row.metadata,
          createdAt: row.created_at,
        };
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
