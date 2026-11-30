import type { SqlValue, SqliteDriver } from "./driver.js";

export interface ObjectStorage {
  sql: {
    exec(query: string, ...bindings: SqlValue[]): { toArray(): object[] };
  };
  transactionSync<T>(work: () => T): T;
}

export class ObjectSqlite implements SqliteDriver {
  readonly #storage: ObjectStorage;

  constructor(storage: ObjectStorage) {
    this.#storage = storage;
  }

  query<T extends object = Record<string, SqlValue>>(
    sql: string,
    params: readonly SqlValue[] = [],
  ): T[] {
    return this.#storage.sql.exec(sql, ...params).toArray() as T[];
  }

  exec(sql: string): void {
    this.#storage.sql.exec(sql);
  }

  transaction<T>(work: () => T): T {
    return this.#storage.transactionSync(work);
  }

  close(): void {}
}
