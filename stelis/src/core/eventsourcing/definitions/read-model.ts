import { hashText } from "../../../shared/hash.js";
import type { Envelope, EventDef } from "./event.js";

export interface ReadModel<Db = any> {
  readonly kind: "readModel";
  readonly database: string;
  readonly events: readonly EventDef[];
  readonly schema: string;
  readonly apply: (event: Envelope, db: Db) => void | Promise<void>;
}

export type ReadModelRecord = Record<string, ReadModel>;

export type ReadModelReader = <Db>(def: ReadModel<Db>) => Promise<Db>;

export function isReadModel(value: unknown): value is ReadModel {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as ReadModel).kind === "readModel"
  );
}

export function readModelHash(def: ReadModel): string {
  return hashText(
    [
      def.schema,
      ...def.events.map((event) => `${event.name}@${event.version}`),
      String(def.apply),
    ].join("\n"),
  );
}
