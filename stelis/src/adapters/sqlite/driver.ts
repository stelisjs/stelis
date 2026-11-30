export type SqlValue = string | number | bigint | null | Uint8Array;

export interface SqliteDriver {
  query<T extends object = Record<string, SqlValue>>(
    sql: string,
    params?: readonly SqlValue[],
  ): T[];
  exec(sql: string): void;
  transaction<T>(work: () => T): T;
  close(): void;
}

export class SqliteBusy extends Error {
  constructor(options?: { cause?: unknown }) {
    super("The SQLite file is locked by another connection.", options);
    this.name = "SqliteBusy";
  }
}
