import type { Pool } from "pg";
import type {
  RunLogEntry,
  RunLogPage,
  RunLogQuery,
  RunLogSink,
} from "../../core/runs/ports/run-log.js";
import { assertSafeIdentifier } from "./sql.js";

export interface RunLogStoreOptions {
  schema?: string;
}

const ENTRY_LIMIT = 200;

/**
 * Reads and writes the recorded output of runs. Rows are ordered by the
 * `bigserial` the insert assigned: a run's chunks are appended by one recorder
 * one flush at a time, so insert order is the order they were written in.
 */
export class RunLogStore implements RunLogSink {
  readonly #pool: Pool;
  readonly #schema: string;
  readonly #table: string;

  constructor(pool: Pool, options: RunLogStoreOptions = {}) {
    this.#pool = pool;
    this.#schema = options.schema ?? "public";
    assertSafeIdentifier(this.#schema);
    this.#table = `"${this.#schema}"."run_logs"`;
  }

  async ensureSchema(): Promise<void> {
    await this.#pool.query(`create schema if not exists "${this.#schema}"`);
    await this.#pool.query(`
      create table if not exists ${this.#table} (
        id bigserial primary key,
        run_id text not null,
        chunk text not null,
        created_at timestamptz not null default now()
      )
    `);
    await this.#pool.query(`
      create index if not exists run_logs_run_id_id_idx
        on ${this.#table} (run_id, id)
    `);
  }

  async append(runId: string, chunks: readonly string[]): Promise<void> {
    if (chunks.length === 0) {
      return;
    }
    const params: unknown[] = [runId];
    const values = chunks.map((chunk) => {
      params.push(stripNulBytes(chunk));
      return `($1, $${params.length})`;
    });
    await this.#pool.query(
      `insert into ${this.#table} (run_id, chunk) values ${values.join(", ")}`,
      params,
    );
  }

  async writeRows(entries: readonly RunLogEntry[]): Promise<void> {
    if (entries.length === 0) {
      return;
    }
    const params: unknown[] = [this.#table];
    const values = entries.map((entry) => {
      params.push(entry.id, entry.runId, entry.chunk, entry.recordedAt);
      const i = params.length;
      return `($${i - 3}, $${i - 2}, $${i - 1}, $${i})`;
    });
    await this.#pool.query(
      `with inserted as (
         insert into ${this.#table} (id, run_id, chunk, created_at) values ${values.join(", ")}
         returning id
       )
       select setval(pg_get_serial_sequence($1, 'id'), max(id)) from inserted`,
      params,
    );
  }

  async entries(query: RunLogQuery = {}): Promise<RunLogPage> {
    const params: unknown[] = [];
    const conditions: string[] = [];
    if (query.before !== undefined) {
      params.push(query.before);
      conditions.push(`id < $${params.length}`);
    }
    if (query.after !== undefined) {
      params.push(query.after);
      conditions.push(`id > $${params.length}`);
    }
    if (query.runIds !== undefined) {
      params.push(query.runIds);
      conditions.push(`run_id = any($${params.length}::text[])`);
    }
    const result = await this.#pool.query<{
      id: string;
      run_id: string;
      chunk: string;
      created_at: Date;
    }>(
      `select id, run_id, chunk, created_at from ${this.#table}
       ${conditions.length ? `where ${conditions.join(" and ")}` : ""}
       order by id ${query.after === undefined ? "desc" : "asc"}
       limit ${ENTRY_LIMIT + 1}`,
      params,
    );
    return {
      entries: result.rows.slice(0, ENTRY_LIMIT).map((row) => ({
        id: row.id,
        runId: row.run_id,
        chunk: row.chunk,
        recordedAt: row.created_at,
      })),
      hasMore: result.rows.length > ENTRY_LIMIT,
    };
  }

  async read(runId: string): Promise<string[]> {
    const result = await this.#pool.query<{ chunk: string }>(
      `select chunk from ${this.#table} where run_id = $1 order by id`,
      [runId],
    );
    return result.rows.map((row) => row.chunk);
  }
}

function stripNulBytes(chunk: string): string {
  return chunk.includes("\0") ? chunk.replaceAll("\0", "") : chunk;
}
