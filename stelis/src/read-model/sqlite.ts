import { z } from "zod";
import type {
  Envelope,
  EventDef,
} from "../core/eventsourcing/definitions/event.js";
import type {
  SqliteReadModel,
  SqliteReadModelDb,
} from "../adapters/sqlite/read-model-database.js";

export type { SqlValue } from "../adapters/sqlite/driver.js";
export type { SqliteReadModel, SqliteReadModelDb };

export interface SqliteReadModelSpec {
  /** Relative to the project root, like `db` in `local({ db })`. One file holds one read model. */
  file: string;
  events: readonly EventDef[];
  /** Creates the tables; it runs on an empty file. */
  schema: string;
  /** Updates the tables for one event, in its newest schema version. It talks only to `db`. */
  apply(event: Envelope, db: SqliteReadModelDb): void;
}

const nonEmpty = z.string().refine((value) => value.trim().length > 0, {
  error: "must not be empty",
});

const SqliteReadModelSpecSchema = z.object({
  file: nonEmpty,
  events: z
    .array(
      z.custom<EventDef>(
        (value) => (value as EventDef | null)?.kind === "event",
        { error: "must be an event" },
      ),
    )
    .min(1, { error: "must list at least one event" }),
  schema: nonEmpty,
  apply: z.custom<SqliteReadModelSpec["apply"]>(
    (value) => typeof value === "function",
    { error: "must be a function" },
  ),
});

/**
 * A SQLite file that Stelis keeps up to date from `events`; query handlers read it
 * through `ctx.readModel`:
 *
 * ```ts
 * export const orders = defineReadModel({
 *   file: "data/orders.db",
 *   events: [OrderPlaced],
 *   schema: `create table orders (id text primary key)`,
 *   apply(event, db) {
 *     if (OrderPlaced.is(event)) {
 *       db.query("insert into orders (id) values (?)", [event.payload.id]);
 *     }
 *   },
 * });
 * ```
 *
 * A change to `schema`, `events` or the source of `apply` rebuilds the file from
 * the start of the log; a change inside a helper `apply` calls does not, so
 * delete the file to rebuild it.
 */
export function defineReadModel(spec: SqliteReadModelSpec): SqliteReadModel {
  const parsed = SqliteReadModelSpecSchema.safeParse(spec);
  if (!parsed.success) {
    throw new TypeError(
      `Read model "${String(spec?.file)}" is invalid:\n${z.prettifyError(parsed.error)}`,
    );
  }
  return { ...parsed.data, kind: "readModel", database: "sqlite" };
}
