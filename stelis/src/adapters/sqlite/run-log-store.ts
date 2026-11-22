import type {
  RunLogEntry,
  RunLogPage,
  RunLogQuery,
  RunLogReads,
  RunLogSink,
} from "../../core/runs/ports/run-log.js";
import type { SqlValue, SqliteDriver } from "./driver.js";

const ENTRY_LIMIT = 200;

export class SqliteRunLogStore implements RunLogSink, RunLogReads {
  readonly #driver: SqliteDriver;

  constructor(driver: SqliteDriver) {
    this.#driver = driver;
  }

  ensureSchema(): void {
    this.#driver.transaction(() => {
      this.#driver.query(`
        create table if not exists run_logs (
          id integer primary key autoincrement,
          run_id text not null,
          chunk text not null,
          created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        )
      `);
      this.#driver.query(
        "create index if not exists run_logs_run_id_id_idx on run_logs (run_id, id)",
      );
    });
  }

  async append(runId: string, chunks: readonly string[]): Promise<void> {
    if (chunks.length === 0) {
      return;
    }
    this.#driver.transaction(() => {
      for (const chunk of chunks) {
        this.#driver.query(
          "insert into run_logs (run_id, chunk) values (?, ?)",
          [runId, chunk.replaceAll("\0", "")],
        );
      }
    });
  }

  writeRows(entries: readonly RunLogEntry[]): void {
    this.#driver.transaction(() => {
      for (const entry of entries) {
        this.#driver.query(
          "insert into run_logs (id, run_id, chunk, created_at) values (?, ?, ?, ?)",
          [
            Number(entry.id),
            entry.runId,
            entry.chunk,
            entry.recordedAt.toISOString(),
          ],
        );
      }
    });
  }

  async entries(query: RunLogQuery = {}): Promise<RunLogPage> {
    const params: SqlValue[] = [];
    const conditions: string[] = [];
    if (query.before !== undefined) {
      params.push(Number(query.before));
      conditions.push("id < ?");
    }
    if (query.after !== undefined) {
      params.push(Number(query.after));
      conditions.push("id > ?");
    }
    if (query.runIds !== undefined) {
      params.push(...query.runIds);
      conditions.push(`run_id in (${query.runIds.map(() => "?").join(", ")})`);
    }
    const rows = this.#driver.query<{
      id: number;
      run_id: string;
      chunk: string;
      created_at: string;
    }>(
      `select id, run_id, chunk, created_at from run_logs
       ${conditions.length ? `where ${conditions.join(" and ")}` : ""}
       order by id ${query.after === undefined ? "desc" : "asc"}
       limit ${ENTRY_LIMIT + 1}`,
      params,
    );
    return {
      entries: rows.slice(0, ENTRY_LIMIT).map((row) => ({
        id: String(row.id),
        runId: row.run_id,
        chunk: row.chunk,
        recordedAt: new Date(row.created_at),
      })),
      hasMore: rows.length > ENTRY_LIMIT,
    };
  }

  async read(runId: string): Promise<string[]> {
    return this.#driver
      .query<{ chunk: string }>(
        "select chunk from run_logs where run_id = ? order by id",
        [runId],
      )
      .map((row) => row.chunk);
  }
}
