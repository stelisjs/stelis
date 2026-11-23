import type { Timers } from "../../core/runs/ports/timers.js";
import type { SqliteDriver } from "./driver.js";

export class SqliteTimers implements Timers {
  readonly #driver: SqliteDriver;
  readonly #setAlarm: (at: number | undefined) => void;
  readonly #listeners: ((key: string) => void)[] = [];

  constructor(
    driver: SqliteDriver,
    setAlarm: (at: number | undefined) => void,
  ) {
    this.#driver = driver;
    this.#setAlarm = setAlarm;
  }

  ensureSchema(): void {
    this.#driver.transaction(() => {
      this.#driver.query(`
        create table if not exists timers (
          key text primary key,
          at integer not null
        )
      `);
    });
  }

  onFire(fired: (key: string) => void): void {
    this.#listeners.push(fired);
  }

  set(key: string, at: Date): void {
    this.#driver.query(
      `insert into timers (key, at) values (?, ?)
       on conflict (key) do update set at = excluded.at`,
      [key, at.getTime()],
    );
    this.#alarm();
  }

  clear(key: string): void {
    if (
      this.#driver.query("delete from timers where key = ? returning key", [
        key,
      ]).length > 0
    ) {
      this.#alarm();
    }
  }

  at(key: string): Date | undefined {
    const [row] = this.#driver.query<{ at: number }>(
      "select at from timers where key = ?",
      [key],
    );
    return row === undefined ? undefined : new Date(row.at);
  }

  fireDue(now = Date.now()): void {
    const due = this.#driver.query<{ key: string }>(
      "delete from timers where at <= ? returning key",
      [now],
    );
    for (const { key } of due) {
      for (const fired of this.#listeners) {
        fired(key);
      }
    }
    this.#alarm();
  }

  #alarm(): void {
    const [row] = this.#driver.query<{ at: number | null }>(
      "select min(at) as at from timers",
    );
    this.#setAlarm(row?.at ?? undefined);
  }
}
