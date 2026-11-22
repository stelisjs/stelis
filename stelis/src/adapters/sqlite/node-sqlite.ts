import type { DatabaseSync } from "node:sqlite";
import { SqliteBusy, type SqlValue, type SqliteDriver } from "./driver.js";

const SQLITE_BUSY = 5;

let sqlite: typeof import("node:sqlite") | undefined;

function loadSqliteWithoutExperimentalWarning(): typeof import("node:sqlite") {
  if (sqlite === undefined) {
    const emitWarning = Object.getOwnPropertyDescriptor(process, "emitWarning")!;
    process.emitWarning = () => {};
    try {
      sqlite = process.getBuiltinModule("node:sqlite");
    } finally {
      Object.defineProperty(process, "emitWarning", emitWarning);
    }
  }
  return sqlite;
}

export interface NodeSqliteOptions {
  busyTimeoutMs?: number;
}

export class NodeSqlite implements SqliteDriver {
  readonly #db: DatabaseSync;
  #savepoints = 0;

  constructor(file: string, options: NodeSqliteOptions = {}) {
    const { DatabaseSync } = loadSqliteWithoutExperimentalWarning();
    this.#db = new DatabaseSync(file, { timeout: options.busyTimeoutMs ?? 5_000 });
  }

  query<T extends object = Record<string, SqlValue>>(
    sql: string,
    params: readonly SqlValue[] = [],
  ): T[] {
    try {
      return this.#db.prepare(sql).all(...params) as T[];
    } catch (err) {
      throw busy(err) ? new SqliteBusy({ cause: err }) : err;
    }
  }

  transaction<T>(work: () => T): T {
    if (this.#db.isTransaction) {
      const name = `s${++this.#savepoints}`;
      this.query(`savepoint ${name}`);
      try {
        const result = work();
        this.query(`release ${name}`);
        return result;
      } catch (err) {
        this.query(`rollback to ${name}`);
        this.query(`release ${name}`);
        throw err;
      } finally {
        this.#savepoints--;
      }
    }
    this.query("begin immediate");
    try {
      const result = work();
      this.query("commit");
      return result;
    } catch (err) {
      if (this.#db.isTransaction) {
        this.query("rollback");
      }
      throw err;
    }
  }

  close(): void {
    if (this.#db.isOpen) {
      this.#db.close();
    }
  }
}

function busy(err: unknown): boolean {
  const code = (err as { errcode?: unknown } | undefined)?.errcode;
  return typeof code === "number" && (code & 0xff) === SQLITE_BUSY;
}
