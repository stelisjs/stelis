import type { Envelope } from "../definitions/event.js";

export interface ReadModelPosition {
  position: number;
  eventId: string | undefined;
  hash: string;
}

export interface ReadModelDatabase<Db = unknown> {
  load(): Promise<ReadModelPosition | undefined>;
  rebuild(schema: string, hash: string): Promise<void>;
  apply(
    events: readonly Envelope[],
    apply: (event: Envelope, db: Db) => unknown,
  ): Promise<void>;
  reader(): Db;
  close(): Promise<void>;
}
