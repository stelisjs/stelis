import type { Bucket } from "../../core/runs/ports/bucket.js";
import type {
  RunLogEntry,
  RunLogPage,
  RunLogQuery,
  RunLogReads,
  RunLogSink,
} from "../../core/runs/ports/run-log.js";
import { reason } from "../../shared/reason.js";
import type { SqlValue, SqliteDriver } from "./driver.js";

const ENTRY_LIMIT = 200;
const SEGMENT_CHARS = 256 * 1024;
const TAIL_KEPT_MS = 60_000;

interface ChunkRow {
  id: number;
  run_id: string;
  created_at: string;
  chunk: string | null;
  segment: string | null;
  idx: number | null;
}

export interface BucketRunLogsOptions {
  segmentChars?: number;
  tailKeptMs?: number;
  warn?(message: string): void;
}

export class BucketRunLogs implements RunLogSink, RunLogReads {
  readonly #driver: SqliteDriver;
  readonly #bucket: Bucket;
  readonly #segmentChars: number;
  readonly #tailKeptMs: number;
  readonly #warn: (message: string) => void;
  #sealing: Promise<void> = Promise.resolve();

  constructor(
    driver: SqliteDriver,
    bucket: Bucket,
    options: BucketRunLogsOptions = {},
  ) {
    this.#driver = driver;
    this.#bucket = bucket;
    this.#segmentChars = options.segmentChars ?? SEGMENT_CHARS;
    this.#tailKeptMs = options.tailKeptMs ?? TAIL_KEPT_MS;
    this.#warn = options.warn ?? (() => {});
  }

  ensureSchema(): void {
    this.#driver.transaction(() => {
      this.#driver.query(`
        create table if not exists run_log_chunks (
          id integer primary key autoincrement,
          run_id text not null,
          created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
          chunk text,
          segment text,
          idx integer
        )
      `);
      this.#driver.query(
        "create index if not exists run_log_chunks_run_id_id_idx on run_log_chunks (run_id, id)",
      );
      this.#driver.query(
        "create index if not exists run_log_chunks_tail_idx on run_log_chunks (run_id, created_at) where segment is null",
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
          "insert into run_log_chunks (run_id, chunk) values (?, ?)",
          [runId, chunk.replaceAll("\0", "")],
        );
      }
    });
    await this.#sealDue();
  }

  async writeRows(entries: readonly RunLogEntry[]): Promise<void> {
    this.#driver.transaction(() => {
      for (const entry of entries) {
        this.#driver.query(
          "insert into run_log_chunks (id, run_id, chunk, created_at) values (?, ?, ?, ?)",
          [
            Number(entry.id),
            entry.runId,
            entry.chunk,
            entry.recordedAt.toISOString(),
          ],
        );
      }
    });
    await this.#sealDue();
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
    const rows = this.#driver.query<ChunkRow>(
      `select * from run_log_chunks
       ${conditions.length ? `where ${conditions.join(" and ")}` : ""}
       order by id ${query.after === undefined ? "desc" : "asc"}
       limit ${ENTRY_LIMIT + 1}`,
      params,
    );
    const page = rows.slice(0, ENTRY_LIMIT);
    const chunks = await this.#chunks(page);
    return {
      entries: page.map((row, index) => ({
        id: String(row.id),
        runId: row.run_id,
        chunk: chunks[index]!,
        recordedAt: new Date(row.created_at),
      })),
      hasMore: rows.length > ENTRY_LIMIT,
    };
  }

  async read(runId: string): Promise<string[]> {
    return this.#chunks(
      this.#driver.query<ChunkRow>(
        "select * from run_log_chunks where run_id = ? order by id",
        [runId],
      ),
    );
  }

  async #chunks(rows: readonly ChunkRow[]): Promise<string[]> {
    const segments = new Map<string, Promise<string[]>>();
    for (const { segment } of rows) {
      if (segment !== null && !segments.has(segment)) {
        segments.set(segment, this.#segment(segment));
      }
    }
    return Promise.all(
      rows.map(async (row) =>
        row.segment === null
          ? (row.chunk ?? "")
          : ((await segments.get(row.segment)!)[row.idx!] ?? ""),
      ),
    );
  }

  async #segment(key: string): Promise<string[]> {
    const segment = await this.#bucket.get(key);
    if (segment === undefined) {
      throw new Error(`The run log segment "${key}" is missing.`);
    }
    return JSON.parse(await segment.text()) as string[];
  }

  #sealDue(): Promise<void> {
    const sealed = this.#sealing.then(async () => {
      const staleBefore = new Date(Date.now() - this.#tailKeptMs).toISOString();
      const due = this.#driver.query<{ run_id: string }>(
        `select run_id from run_log_chunks where segment is null
         group by run_id
         having sum(length(chunk)) >= ? or min(created_at) < ?`,
        [this.#segmentChars, staleBefore],
      );
      for (const { run_id } of due) {
        try {
          await this.#seal(run_id);
        } catch (err) {
          this.#warn(
            `Moving the output of run ${run_id} out of the database failed: ${reason(err)}`,
          );
        }
      }
    });
    this.#sealing = sealed.catch(() => {});
    return sealed;
  }

  async #seal(runId: string): Promise<void> {
    const rows = this.#driver.query<{ id: number; chunk: string }>(
      "select id, chunk from run_log_chunks where run_id = ? and segment is null order by id",
      [runId],
    );
    if (rows.length === 0) {
      return;
    }
    const key = `run-logs/${encodeURIComponent(runId)}/${rows[0]!.id}`;
    await this.#bucket.put(key, JSON.stringify(rows.map((row) => row.chunk)), {
      contentType: "application/json",
    });
    this.#driver.transaction(() => {
      for (const [index, { id }] of rows.entries()) {
        this.#driver.query(
          "update run_log_chunks set chunk = null, segment = ?, idx = ? where id = ?",
          [key, index, id],
        );
      }
    });
  }
}
