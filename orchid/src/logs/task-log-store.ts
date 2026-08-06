// Where a task session's output outlives the session: the `task_logs` table.
//
// Not the event log. Terminal output is not a fact anybody folds — no envelope,
// no type, nothing a projection reacts to — so it is stored as diagnostics,
// keyed by task id and read back in write order.

import type { Pool } from "pg";
import { assertSafeIdentifier } from "../event-store/sql.js";

export interface TaskLogStoreOptions {
  // Postgres schema the table lives in, beside the `events` one. Defaults to `public`.
  schema?: string;
}

// One task's log as the index lists it: enough to find and size it without
// reading it. `bytes` is what was stored, so it counts the escape sequences too.
export interface TaskLogSummary {
  taskId: string;
  bytes: number;
  lastAt: Date;
}

// The index is a finding aid, not a report: a reader narrows it rather than pages it.
const INDEX_LIMIT = 200;

/**
 * Reads and writes the recorded output of task sessions. Rows are ordered by the
 * `bigserial` the insert assigned: a task's chunks are appended by one recorder
 * one flush at a time, so insert order is the order they were written in.
 */
export class TaskLogStore {
  readonly #pool: Pool;
  readonly #schema: string;
  readonly #table: string;

  constructor(pool: Pool, options: TaskLogStoreOptions = {}) {
    this.#pool = pool;
    this.#schema = options.schema ?? "public";
    assertSafeIdentifier(this.#schema);
    this.#table = `"${this.#schema}"."task_logs"`;
  }

  async ensureSchema(): Promise<void> {
    await this.#pool.query(`create schema if not exists "${this.#schema}"`);
    await this.#pool.query(`
      create table if not exists ${this.#table} (
        id bigserial primary key,
        task_id text not null,
        chunk text not null,
        created_at timestamptz not null default now()
      )
    `);
    // Every read is one task's whole log in order; nothing queries across tasks.
    await this.#pool.query(`
      create index if not exists task_logs_task_id_id_idx
        on ${this.#table} (task_id, id)
    `);
  }

  // Appends chunks for one task, in argument order, as a single statement — and so
  // a single transaction: a flush lands whole or not at all.
  async append(taskId: string, chunks: readonly string[]): Promise<void> {
    if (chunks.length === 0) return;
    const params: unknown[] = [taskId];
    const values = chunks.map((chunk) => {
      params.push(sanitize(chunk));
      return `($1, $${params.length})`;
    });
    await this.#pool.query(
      `insert into ${this.#table} (task_id, chunk) values ${values.join(", ")}`,
      params,
    );
  }

  /**
   * Which tasks have a recorded log, most recently written first. Ordered by the
   * last row's id rather than its timestamp: id order is write order, and two
   * flushes in the same millisecond would otherwise come back in either order.
   *
   * `taskId` narrows by substring, case-insensitively: the whole id is a uuid
   * nobody types out, and the tail of one is what a reader has.
   */
  async index(taskId?: string): Promise<TaskLogSummary[]> {
    const params: unknown[] = [];
    let filter = "";
    if (taskId !== undefined && taskId !== "") {
      params.push(`%${escapeLike(taskId)}%`);
      filter = `where task_id ilike $${params.length}`;
    }

    const result = await this.#pool.query<{ task_id: string; bytes: string; last_at: Date }>(
      `select
         task_id,
         sum(octet_length(chunk)) as bytes,
         max(created_at) as last_at
       from ${this.#table}
       ${filter}
       group by task_id
       order by max(id) desc
       limit ${INDEX_LIMIT}`,
      params,
    );
    return result.rows.map((row) => ({
      taskId: row.task_id,
      bytes: Number(row.bytes),
      lastAt: row.last_at,
    }));
  }

  // A task's whole recorded output, in the chunks it was written in, oldest first.
  // Empty for a task no session ever ran for.
  async read(taskId: string): Promise<string[]> {
    const result = await this.#pool.query<{ chunk: string }>(
      `select chunk from ${this.#table} where task_id = $1 order by id`,
      [taskId],
    );
    return result.rows.map((row) => row.chunk);
  }
}

// Postgres `text` cannot hold a NUL byte, and a PTY can emit one — a program
// writing binary to its stdout, a terminal query's reply. Dropping them costs a
// log nothing readable and is the difference between storing the chunk and losing
// the flush it was in.
function sanitize(chunk: string): string {
  return chunk.includes("\0") ? chunk.replaceAll("\0", "") : chunk;
}

// A filter is a substring, so `%` and `_` in it are characters a task id can
// contain rather than wildcards a reader meant.
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}
