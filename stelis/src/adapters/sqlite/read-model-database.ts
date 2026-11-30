import type { Envelope } from "../../core/eventsourcing/definitions/event.js";
import type { ReadModel } from "../../core/eventsourcing/definitions/read-model.js";
import type {
  ReadModelDatabase,
  ReadModelPosition,
} from "../../core/eventsourcing/ports/read-model-database.js";
import type { SqliteDriver } from "./driver.js";

export type SqliteReadModelDb = Pick<SqliteDriver, "query">;

export interface SqliteReadModel extends ReadModel<SqliteReadModelDb> {
  readonly database: "sqlite";
  readonly file: string;
  readonly apply: (event: Envelope, db: SqliteReadModelDb) => void;
}

export function isSqliteReadModel(def: ReadModel): def is SqliteReadModel {
  return def.database === "sqlite";
}

const POSITION = "stelis_read_model";

export class SqliteReadModelDatabase implements ReadModelDatabase<SqliteReadModelDb> {
  readonly #driver: SqliteDriver;
  readonly #writer: SqliteReadModelDb;
  readonly #reader: SqliteReadModelDb;

  constructor(driver: SqliteDriver) {
    this.#driver = driver;
    this.#writer = { query: (sql, params) => driver.query(sql, params) };
    this.#reader = {
      query: (sql, params) => {
        driver.query("pragma query_only = on");
        try {
          return driver.query(sql, params);
        } finally {
          driver.query("pragma query_only = off");
        }
      },
    };
  }

  async load(): Promise<ReadModelPosition | undefined> {
    const tables = this.#driver.query(
      "select 1 from sqlite_schema where type = 'table' and name = ?",
      [POSITION],
    );
    if (tables.length === 0) {
      return undefined;
    }
    const [row] = this.#driver.query<{
      position: number;
      event_id: string | null;
      hash: string;
    }>(`select position, event_id, hash from ${POSITION}`);
    return row === undefined
      ? undefined
      : {
          position: Number(row.position),
          eventId: row.event_id ?? undefined,
          hash: row.hash,
        };
  }

  async rebuild(schema: string, hash: string): Promise<void> {
    const driver = this.#driver;
    const [keys] = driver.query<{ foreign_keys: number }>(
      "pragma foreign_keys",
    );
    driver.query("pragma foreign_keys = off");
    try {
      driver.transaction(() => {
        const owned = driver.query<{ type: string; name: string }>(
          "select type, name from sqlite_schema where type in ('table', 'view') and name not like 'sqlite\\_%' escape '\\'",
        );
        for (const { type, name } of owned) {
          driver.query(
            `drop ${type} if exists "${name.replaceAll('"', '""')}"`,
          );
        }
        driver.exec(schema);
        driver.query(
          `create table ${POSITION} (position integer not null, event_id text, hash text not null)`,
        );
        driver.query(
          `insert into ${POSITION} (position, event_id, hash) values (0, null, ?)`,
          [hash],
        );
      });
    } finally {
      driver.query(
        `pragma foreign_keys = ${keys?.foreign_keys ? "on" : "off"}`,
      );
    }
  }

  async apply(
    events: readonly Envelope[],
    apply: (event: Envelope, db: SqliteReadModelDb) => unknown,
  ): Promise<void> {
    const last = events.at(-1);
    if (last === undefined) {
      return;
    }
    this.#driver.transaction(() => {
      for (const event of events) {
        const result = apply(event, this.#writer);
        if (
          typeof (result as PromiseLike<unknown> | undefined)?.then ===
          "function"
        ) {
          throw new TypeError(
            "A SQLite read model's apply is synchronous; it returned a promise.",
          );
        }
      }
      this.#driver.query(`update ${POSITION} set position = ?, event_id = ?`, [
        last.position,
        last.id,
      ]);
    });
  }

  reader(): SqliteReadModelDb {
    return this.#reader;
  }

  async close(): Promise<void> {
    this.#driver.close();
  }
}
