import type { EventKind } from "./event.js";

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

export class ConcurrencyError extends Error {
  readonly streamId: string;
  readonly expectedVersion: number;
  readonly actualVersion: number;

  constructor(streamId: string, expectedVersion: number, actualVersion: number) {
    super(
      `Concurrency conflict on stream "${streamId}": expected version ${expectedVersion}, but it is at ${actualVersion}.`,
    );
    this.name = "ConcurrencyError";
    this.streamId = streamId;
    this.expectedVersion = expectedVersion;
    this.actualVersion = actualVersion;
  }
}

export class AppendConflictError extends Error {
  readonly streamId: string;
  readonly attempts: number;

  constructor(streamId: string, attempts: number, options?: { cause?: unknown }) {
    super(
      `Append to stream "${streamId}" gave up after ${attempts} attempts due to sustained contention.`,
      options,
    );
    this.name = "AppendConflictError";
    this.streamId = streamId;
    this.attempts = attempts;
  }
}
