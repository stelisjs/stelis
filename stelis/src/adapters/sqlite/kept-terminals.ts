import type { KeptTerminals } from "../../core/runs/ports/kept-terminals.js";
import type { SessionHealth } from "../../core/runs/services/terminals.js";
import type { SqliteDriver } from "./driver.js";

export class SqliteKeptTerminals implements KeptTerminals {
  readonly #driver: SqliteDriver;

  constructor(driver: SqliteDriver) {
    this.#driver = driver;
  }

  ensureSchema(): void {
    this.#driver.transaction(() => {
      this.#driver.query(`
        create table if not exists machine_terminals (
          machine_id text primary key,
          terminals text not null
        )
      `);
    });
  }

  async load(): Promise<ReadonlyMap<string, SessionHealth[]>> {
    return new Map(
      this.#driver
        .query<{ machine_id: string; terminals: string }>(
          "select machine_id, terminals from machine_terminals",
        )
        .map((row) => [
          row.machine_id,
          JSON.parse(row.terminals) as SessionHealth[],
        ]),
    );
  }

  save(machineId: string, terminals: SessionHealth[] | undefined): void {
    if (terminals === undefined) {
      this.#driver.query("delete from machine_terminals where machine_id = ?", [
        machineId,
      ]);
      return;
    }
    this.#driver.query(
      `insert into machine_terminals (machine_id, terminals) values (?, ?)
       on conflict (machine_id) do update set terminals = excluded.terminals`,
      [machineId, JSON.stringify(terminals)],
    );
  }
}
