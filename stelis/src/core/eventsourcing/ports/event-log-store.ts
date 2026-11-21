import type { EventKind } from "../definitions/event.js";

export interface NewEventRow {
  kind?: EventKind;
  type: string;
  payload: unknown;
  metadata: unknown;
  schemaVersion?: number;
}

export type ExpectedVersion = number | "any";

export interface AppendToStream {
  streamId?: string;
  expectedVersion?: ExpectedVersion;
  events: NewEventRow[];
}

export interface AppendResult {
  position: number;
  version: number | null;
}

export interface StoredEventRow {
  globalPosition: number;
  streamId: string;
  version: number | null;
  kind: EventKind;
  type: string;
  payload: unknown;
  metadata: unknown;
  createdAt: Date;
  /** The event schema version the payload was written against; absent means 1. */
  schemaVersion?: number | null;
}

export interface SchemaVersionCount {
  type: string;
  schemaVersion: number;
  count: number;
}

export interface ReadOptions {
  fromPosition?: number;
  kinds?: EventKind[];
  types?: string[];
  streamId?: string;
  correlationId?: string;
  batchSize?: number;
}

export interface EventLogStore {
  append(batch: AppendToStream): Promise<AppendResult[]>;
  read(options?: ReadOptions): AsyncGenerator<StoredEventRow>;
  readLast(type: string): Promise<StoredEventRow | undefined>;
  head(): Promise<number>;
  watch?(wake: () => void): () => void;
}
