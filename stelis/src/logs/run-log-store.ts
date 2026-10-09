// Where a run's output outlives the process that hosted it: the `run_logs` table.
//
// Not the event log. Terminal output is not a fact anybody folds: no envelope,
// no type, nothing a projection reacts to. So it is stored as diagnostics,
// keyed by run id and read back in write order.

import type { Pool } from "pg";
import { assertSafeIdentifier } from "../event-store/sql.js";

export interface RunLogStoreOptions {
  // Postgres schema the table lives in, beside the `events` one. Defaults to `public`.
  schema?: string;
}

// One run's log as the index lists it: enough to find and size it without
// reading it. `bytes` is what was stored, so it counts the escape sequences too.
export interface RunLogSummary {
  runId: string;
  bytes: number;
  lastAt: Date;
}

// IDs stay strings: Postgres bigint can exceed JavaScript's safe integer range.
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

// The index is a finding aid, not a report: a reader narrows it rather than pages it.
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
    // Per-run reads use this index; the timeline uses the primary key across runs.
    await this.#pool.query(`
      create index if not exists run_logs_run_id_id_idx
        on ${this.#table} (run_id, id)
    `);
  }

  // Appends chunks for one run, in argument order, as a single statement and so
  // a single transaction: a flush lands whole or not at all.
  async append(runId: string, chunks: readonly string[]): Promise<void> {
    if (chunks.length === 0) return;
    const params: unknown[] = [runId];
    const values = chunks.map((chunk) => {
      params.push(sanitize(chunk));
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

  // Initial/older pages read backwards; catch-up reads forwards so a busy
  // recorder cannot push unread chunks out of the next page.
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

  // A run's whole recorded output, in the chunks it was written in, oldest first.
  // Empty for a run that recorded nothing.
  async read(runId: string): Promise<string[]> {
    const result = await this.#pool.query<{ chunk: string }>(
      `select chunk from ${this.#table} where run_id = $1 order by id`,
      [runId],
    );
    return result.rows.map((row) => row.chunk);
  }
}

// Postgres `text` cannot hold a NUL byte, and a PTY can emit one: a program
// writing binary to its stdout, a terminal query's reply. Dropping them costs a
// log nothing readable and is the difference between storing the chunk and losing
// the flush it was in.
function sanitize(chunk: string): string {
  return chunk.includes("\0") ? chunk.replaceAll("\0", "") : chunk;
}

// A filter is a substring, so `%` and `_` in it are characters a run id can
// contain rather than wildcards a reader meant.
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}
