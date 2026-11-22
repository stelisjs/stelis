import type {
  RouterState,
  StoredRouterState,
} from "../../core/runs/ports/router-state.js";
import type { SqliteDriver } from "./driver.js";

export class SqliteRouterState implements RouterState {
  readonly #driver: SqliteDriver;
  readonly #key: string;

  constructor(driver: SqliteDriver, key = "router") {
    this.#driver = driver;
    this.#key = key;
  }

  ensureSchema(): void {
    this.#driver.transaction(() => {
      this.#driver.query(`
        create table if not exists router_state (
          key text primary key,
          state text not null
        )
      `);
    });
  }

  async load(): Promise<StoredRouterState | undefined> {
    const [row] = this.#driver.query<{ state: string }>(
      "select state from router_state where key = ?",
      [this.#key],
    );
    if (row === undefined) {
      return undefined;
    }
    const state = JSON.parse(row.state) as StoredRouterState;
    return {
      ...state,
      commands: state.commands.map((open) => ({
        ...open,
        command: {
          ...open.command,
          timestamp: new Date(open.command.timestamp),
        },
      })),
    };
  }

  async save(state: StoredRouterState): Promise<void> {
    this.#driver.transaction(() => {
      this.#driver.query(
        `insert into router_state (key, state) values (?, ?)
         on conflict (key) do update set state = excluded.state`,
        [this.#key, JSON.stringify(state)],
      );
    });
  }
}
