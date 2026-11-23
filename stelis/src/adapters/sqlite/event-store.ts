import {
  DEFAULT_STREAM,
  type EventKind,
} from "../../core/eventsourcing/definitions/event.js";
import {
  AppendsPaused,
  ConcurrencyError,
  ImportRefused,
} from "../../core/eventsourcing/errors/event-errors.js";
import type {
  AppendResult,
  AppendToStream,
  EventLogStore,
  NewEventRow,
  ReadOptions,
  SchemaVersionCount,
  StoredEventRow,
} from "../../core/eventsourcing/ports/event-log-store.js";
import type { SqlValue, SqliteDriver } from "./driver.js";

interface DatabaseEventRow {
  global_position: number;
  stream_id: string;
  version: number | null;
  kind: EventKind;
  type: string;
  payload: string;
  metadata: string;
  created_at: string;
  schema_version: number | null;
}

const COLUMNS =
  "global_position, stream_id, version, kind, type, payload, metadata, created_at, schema_version";

const CORRELATION = "json_extract(metadata, '$.correlationId')";

const DEFAULT_BATCH_SIZE = 500;
const WATCH_POLL_MS = 500;

function storedRow(row: DatabaseEventRow): StoredEventRow {
  return {
    globalPosition: row.global_position,
    streamId: row.stream_id,
    version: row.version,
    kind: row.kind,
    type: row.type,
    payload: JSON.parse(row.payload),
    metadata: JSON.parse(row.metadata),
    createdAt: new Date(row.created_at),
    schemaVersion: row.schema_version,
  };
}

function assertPositiveBatchSize(batchSize: number): void {
  if (!Number.isInteger(batchSize) || batchSize < 1) {
    throw new Error(`batchSize must be a positive integer, got ${batchSize}.`);
  }
}

function placeholders(values: readonly unknown[]): string {
  return values.map(() => "?").join(", ");
}

function readFilter(params: SqlValue[], options: ReadOptions): string {
  let filter = "";
  if (options.types && options.types.length > 0) {
    params.push(...options.types);
    filter += ` and type in (${placeholders(options.types)})`;
  }
  if (options.kinds && options.kinds.length > 0) {
    params.push(...options.kinds);
    filter += ` and kind in (${placeholders(options.kinds)})`;
  }
  if (options.streamId !== undefined) {
    params.push(options.streamId);
    filter += " and stream_id = ?";
  }
  if (options.correlationId !== undefined) {
    params.push(options.correlationId);
    filter += ` and ${CORRELATION} = ?`;
  }
  return filter;
}

export interface SqliteEventStoreOptions {
  batchSize?: number;
}

export interface RewriteResult {
  archive: string;
  copied: number;
}

export class SqliteEventStore implements EventLogStore {
  readonly #driver: SqliteDriver;
  readonly #batchSize: number;
  readonly #watchers = new Set<() => void>();
  #seeded: Promise<void> = Promise.resolve();
  #paused: string | undefined;

  constructor(driver: SqliteDriver, options: SqliteEventStoreOptions = {}) {
    this.#driver = driver;
    this.#batchSize = options.batchSize ?? DEFAULT_BATCH_SIZE;
    assertPositiveBatchSize(this.#batchSize);
  }

  ensureSchema(): void {
    this.#driver.transaction(() => this.#createTable());
  }

  #createTable(): void {
    this.#driver.query(`
      create table if not exists events (
        global_position integer primary key autoincrement,
        stream_id text not null default '${DEFAULT_STREAM}',
        version integer,
        kind text not null default 'event',
        type text not null,
        payload text not null,
        metadata text not null,
        created_at text not null default (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        schema_version integer,
        unique (stream_id, version)
      )
    `);
    this.#driver.query(
      `create index if not exists events_type_position_idx
       on events (type, global_position) where kind = 'event'`,
    );
    this.#driver.query(
      `create index if not exists events_correlation_position_idx
       on events (${CORRELATION}, global_position)`,
    );
  }

  seedIfEmpty(seed: (store: EventLogStore) => Promise<void>): Promise<void> {
    const seeded = this.#seeded.then(async () => {
      this.#driver.query("begin immediate");
      try {
        if (this.#driver.query("select 1 from events limit 1").length === 0) {
          await seed(this);
        }
        this.#driver.query("commit");
      } catch (err) {
        this.#driver.query("rollback");
        throw err;
      }
      this.#wake();
    });
    this.#seeded = seeded.catch(() => {});
    return seeded;
  }

  pauseAppends(why: string): () => void {
    this.#paused = why;
    return () => {
      this.#paused = undefined;
    };
  }

  async append(batch: AppendToStream): Promise<AppendResult[]> {
    if (this.#paused !== undefined) {
      throw new AppendsPaused(this.#paused);
    }
    const { events } = batch;
    if (events.length === 0) {
      return [];
    }
    const streamId = batch.streamId ?? DEFAULT_STREAM;
    const expectedVersion = batch.expectedVersion ?? "any";
    if (streamId === DEFAULT_STREAM && typeof expectedVersion === "number") {
      throw new TypeError(
        `Optimistic concurrency (expectedVersion) is not supported on the unversioned "${DEFAULT_STREAM}" stream.`,
      );
    }
    const results = this.#driver.transaction(() => {
      if (streamId === DEFAULT_STREAM) {
        return events.map((row) => this.#insert(row, streamId, null));
      }
      const current = this.#streamVersion(streamId);
      if (typeof expectedVersion === "number" && expectedVersion !== current) {
        throw new ConcurrencyError(streamId, expectedVersion, current);
      }
      return events.map((row, i) =>
        this.#insert(row, streamId, current + i + 1),
      );
    });
    this.#wake();
    return results;
  }

  #insert(
    row: NewEventRow,
    streamId: string,
    version: number | null,
  ): AppendResult {
    const [inserted] = this.#driver.query<{ global_position: number }>(
      `insert into events (stream_id, version, kind, type, payload, metadata, schema_version)
       values (?, ?, ?, ?, ?, ?, ?)
       returning global_position`,
      [
        streamId,
        version,
        row.kind ?? "event",
        row.type,
        JSON.stringify(row.payload),
        JSON.stringify(row.metadata),
        row.schemaVersion ?? null,
      ],
    );
    return { position: inserted!.global_position, version };
  }

  #streamVersion(streamId: string): number {
    const [row] = this.#driver.query<{ version: number }>(
      "select coalesce(max(version), 0) as version from events where stream_id = ?",
      [streamId],
    );
    return row!.version;
  }

  async *read(options: ReadOptions = {}): AsyncGenerator<StoredEventRow> {
    const batchSize = options.batchSize ?? this.#batchSize;
    assertPositiveBatchSize(batchSize);
    if (options.types?.length === 0 || options.kinds?.length === 0) {
      return;
    }
    let after = options.fromPosition ?? 0;
    while (true) {
      const rows = this.#page("events", after, options, batchSize);
      for (const row of rows) {
        yield row;
      }
      if (rows.length < batchSize) {
        return;
      }
      after = rows[rows.length - 1]!.globalPosition;
    }
  }

  #page(
    table: string,
    after: number,
    options: ReadOptions,
    limit: number,
  ): StoredEventRow[] {
    const params: SqlValue[] = [after];
    const filter = readFilter(params, options);
    params.push(limit);
    return this.#driver
      .query<DatabaseEventRow>(
        `select ${COLUMNS} from "${table}"
         where global_position > ?${filter}
         order by global_position
         limit ?`,
        params,
      )
      .map(storedRow);
  }

  async readLast(type: string): Promise<StoredEventRow | undefined> {
    const [row] = this.#driver.query<DatabaseEventRow>(
      `select ${COLUMNS} from events
       where type = ? and kind = 'event'
       order by global_position desc
       limit 1`,
      [type],
    );
    return row === undefined ? undefined : storedRow(row);
  }

  async head(): Promise<number> {
    const [row] = this.#driver.query<{ head: number }>(
      "select coalesce(max(global_position), 0) as head from events",
    );
    return row!.head;
  }

  async count(): Promise<number> {
    const [row] = this.#driver.query<{ count: number }>(
      "select count(*) as count from events",
    );
    return row!.count;
  }

  watch(wake: () => void): () => void {
    this.#watchers.add(wake);
    let seen = this.#dataVersion();
    const poll = setInterval(() => {
      const version = this.#dataVersion();
      if (version !== seen) {
        seen = version;
        wake();
      }
    }, WATCH_POLL_MS);
    const first = setTimeout(wake, 0);
    return () => {
      this.#watchers.delete(wake);
      clearInterval(poll);
      clearTimeout(first);
    };
  }

  #dataVersion(): number {
    return this.#driver.query<{ data_version: number }>(
      "pragma data_version",
    )[0]!.data_version;
  }

  #wake(): void {
    for (const wake of this.#watchers) {
      wake();
    }
  }

  async countSchemaVersions(): Promise<SchemaVersionCount[]> {
    return this.#driver
      .query<{ type: string; schema_version: number; count: number }>(
        `select type, coalesce(schema_version, 1) as schema_version, count(*) as count
         from events
         where kind = 'event'
         group by 1, 2
         order by 1, 2`,
      )
      .map((row) => ({
        type: row.type,
        schemaVersion: row.schema_version,
        count: row.count,
      }));
  }

  rewrite(
    transform: (row: StoredEventRow) => StoredEventRow,
    suffix: string,
  ): RewriteResult {
    const result = this.#driver.transaction(() => {
      const archive = this.#freeTableName(`events_${suffix}`);
      for (const { name } of this.#driver.query<{ name: string }>(
        "select name from sqlite_master where type = 'index' and tbl_name = 'events' and sql is not null",
      )) {
        this.#driver.query(`drop index "${name}"`);
      }
      this.#driver.query(`alter table events rename to "${archive}"`);
      this.#createTable();

      let copied = 0;
      let after = 0;
      while (true) {
        const rows = this.#page(archive, after, {}, this.#batchSize);
        for (const row of rows) {
          this.#insertStored(transform(row));
        }
        copied += rows.length;
        if (rows.length < this.#batchSize) {
          break;
        }
        after = rows[rows.length - 1]!.globalPosition;
      }

      const [sequence] = this.#driver.query<{ seq: number }>(
        "select seq from sqlite_sequence where name = ?",
        [archive],
      );
      if (sequence !== undefined) {
        this.#driver.query("delete from sqlite_sequence where name = 'events'");
        this.#driver.query(
          "insert into sqlite_sequence (name, seq) values ('events', ?)",
          [sequence.seq],
        );
      }
      return { archive, copied };
    });
    this.#wake();
    return result;
  }

  importRows(rows: readonly StoredEventRow[]): void {
    this.#driver.transaction(() => {
      this.#driver.query(
        "create table if not exists events_imported (through integer not null)",
      );
      const [head] = this.#driver.query<{ head: number }>(
        "select coalesce(max(global_position), 0) as head from events",
      );
      const [imported] = this.#driver.query<{ through: number }>(
        "select through from events_imported",
      );
      if (head!.head !== (imported?.through ?? 0)) {
        throw new ImportRefused(
          "The log holds entries that were not copied into it. Copy into an empty log.",
        );
      }
      const first = rows[0];
      if (first === undefined) {
        return;
      }
      if (first.globalPosition <= head!.head) {
        throw new ImportRefused(
          `The copied rows start at position ${first.globalPosition}, but the log already holds position ${head!.head}.`,
        );
      }
      for (const row of rows) {
        this.#insertStored(row);
      }
      this.#driver.query("delete from events_imported");
      this.#driver.query("insert into events_imported (through) values (?)", [
        rows.at(-1)!.globalPosition,
      ]);
    });
  }

  writeRows(rows: readonly StoredEventRow[]): void {
    this.#driver.transaction(() => {
      for (const row of rows) {
        this.#insertStored(row);
      }
    });
    this.#wake();
  }

  #insertStored(row: StoredEventRow): void {
    this.#driver.query(
      `insert into events (${COLUMNS}) values (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.globalPosition,
        row.streamId,
        row.version,
        row.kind,
        row.type,
        JSON.stringify(row.payload),
        JSON.stringify(row.metadata),
        row.createdAt.toISOString(),
        row.schemaVersion ?? null,
      ],
    );
  }

  #freeTableName(base: string): string {
    if (!/^[a-z0-9_]+$/i.test(base)) {
      throw new Error(`Unsafe SQL identifier: "${base}".`);
    }
    for (let n = 1; ; n++) {
      const name = n === 1 ? base : `${base}_${n}`;
      if (
        this.#driver.query("select 1 from sqlite_master where name = ?", [name])
          .length === 0
      ) {
        return name;
      }
    }
  }
}
