import { SqliteBusy, type SqliteDriver } from "./driver.js";
import { NodeSqlite } from "./node-sqlite.js";

export function openLogFile(file: string): SqliteDriver {
  const driver = new NodeSqlite(file);
  try {
    driver.query("pragma journal_mode = wal");
  } catch (err) {
    driver.close();
    throw err;
  }
  return driver;
}

export function lockLogFile(file: string): (() => void) | undefined {
  const lock = new NodeSqlite(`${file}-lock`, { busyTimeoutMs: 0 });
  try {
    lock.query("begin exclusive");
  } catch (err) {
    lock.close();
    if (err instanceof SqliteBusy) {
      return undefined;
    }
    throw err;
  }
  return () => {
    lock.close();
  };
}
