import type {
  ProjectionStates,
  StoredProjection,
} from "../../core/eventsourcing/ports/projection-states.js";
import { decodeValue, encodeValue } from "../../shared/stored-value.js";
import type { SqliteDriver } from "./driver.js";

export class SqliteProjectionStates implements ProjectionStates {
  readonly #driver: SqliteDriver;

  constructor(driver: SqliteDriver) {
    this.#driver = driver;
  }

  ensureSchema(): void {
    this.#driver.transaction(() => {
      this.#driver.query(`
        create table if not exists projection_states (
          key text primary key,
          position integer not null,
          state text not null
        )
      `);
    });
  }

  async load(key: string): Promise<StoredProjection | undefined> {
    const [row] = this.#driver.query<{ position: number; state: string }>(
      "select position, state from projection_states where key = ?",
      [key],
    );
    return row === undefined
      ? undefined
      : { position: row.position, state: decodeValue(row.state) };
  }

  async save(
    key: string,
    { position, state }: StoredProjection,
  ): Promise<void> {
    this.#driver.query(
      `insert into projection_states (key, position, state) values (?, ?, ?)
       on conflict (key) do update set position = excluded.position, state = excluded.state`,
      [key, position, encodeValue(state)],
    );
  }
}
