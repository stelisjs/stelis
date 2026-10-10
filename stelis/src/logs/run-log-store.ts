import type { Pool } from "pg";
import { assertSafeIdentifier } from "../event-store/sql.js";

export interface RunLogStoreOptions {
  schema?: string;
}

export interface RunLogSummary {
  runId: string;
  bytes: number;
  lastAt: Date;
}

export interface RunLogEntry {
  id: string;
  runId: string;
  chunk: string;
  recordedAt: Date;
}

export interface RunLogQuery {
  before?: string;
  after?: string;
  runIds?: readonly string[];
}

export interface RunLogPage {
  entries: RunLogEntry[];
  hasMore: boolean;
}

const ENTRY_LIMIT = 200;

const INDEX_LIMIT = 200;

/**
 * Reads and writes the recorded output of runs. Rows are ordered by the
 * `bigserial` the insert assigned: a run's chunks are appended by one recorder
 * one flush at a time, so insert order is the order they were written in.
 */
export class RunLogStore {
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
    if (chunks.length === 0) return;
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

  /**
   * Which runs have a recorded log, most recently written first. Ordered by the
   * last row's id rather than its timestamp: id order is write order, and two
   * flushes in the same millisecond would otherwise come back in either order.
   *
   * `runId` narrows by substring, case-insensitively: the whole id is a uuid
   * nobody types out, and the tail of one is what a reader has.
   */
  async index(runId?: string): Promise<RunLogSummary[]> {
    const params: unknown[] = [];
    let filter = "";
    if (runId !== undefined && runId !== "") {
      params.push(`%${escapeLike(runId)}%`);
      filter = `where run_id ilike $${params.length}`;
    }

    const result = await this.#pool.query<{ run_id: string; bytes: string; last_at: Date }>(
      `select
         run_id,
         sum(octet_length(chunk)) as bytes,
         max(created_at) as last_at
       from ${this.#table}
       ${filter}
       group by run_id
       order by max(id) desc
       limit ${INDEX_LIMIT}`,
      params,
    );
    return result.rows.map((row) => ({
      runId: row.run_id,
      bytes: Number(row.bytes),
      lastAt: row.last_at,
    }));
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

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}
