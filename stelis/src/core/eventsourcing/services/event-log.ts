import { uuidv7 } from "uuidv7";
import type {
  CommandDef,
  CommandRegistry,
  Pending,
} from "../definitions/command.js";
import {
  DEFAULT_STREAM,
  type Envelope,
  type EventDef,
  type EventKind,
  type EventRegistry,
} from "../definitions/event.js";
import type {
  AppendResult,
  AppendToStream,
  EventLogStore,
  ExpectedVersion,
  NewEventRow,
  StoredEventRow,
} from "../ports/event-log-store.js";
import { reason } from "../../../shared/reason.js";
import { storedVersion, upcast } from "./upcast.js";

export interface EventLogOptions {
  store: EventLogStore;
  registry: EventRegistry;
  commands?: CommandRegistry;
  warn?: (message: string) => void;
}

export interface AppendOptions {
  origin: string;
  causationId?: string;
  correlationId?: string;
  processManagerId?: string;
  runId?: string;
  streamId?: string;
  expectedVersion?: ExpectedVersion;
}

export interface LogReadOptions {
  fromPosition?: number;
  types?: string[];
  streamId?: string;
  correlationId?: string;
  kinds?: EventKind[];
}

const DEFAULT_KINDS: EventKind[] = ["event"];
const DEFAULT_LIVE_BUFFER_LIMIT = 10_000;

export interface ReadThenLiveOptions extends Omit<
  LogReadOptions,
  "correlationId"
> {
  signal?: AbortSignal;
  liveBufferLimit?: number;
  onCaughtUp?: () => void;
}

export type Subscriber = (event: Envelope) => void;

interface EnvelopeMetadata {
  id: string;
  origin: string;
  causationId?: string;
  correlationId: string;
  processManagerId?: string;
  runId?: string;
  timestamp: string;
}

function rowToEnvelope(row: StoredEventRow): Envelope {
  const meta = row.metadata as EnvelopeMetadata;
  return {
    id: meta.id,
    kind: row.kind,
    type: row.type,
    payload: row.payload,
    causationId: meta.causationId,
    correlationId: meta.correlationId,
    processManagerId: meta.processManagerId,
    runId: meta.runId,
    origin: meta.origin,
    timestamp: new Date(meta.timestamp),
    position: row.globalPosition,
    streamId: row.streamId,
    version: row.version ?? undefined,
  };
}

function readable(row: StoredEventRow, registry: EventRegistry): Envelope {
  const envelope = rowToEnvelope(row);
  const def = row.kind === "event" ? registry.get(row.type) : undefined;
  if (def === undefined) {
    return envelope;
  }
  try {
    return {
      ...envelope,
      payload: upcast(def, row.payload, storedVersion(row.schemaVersion)),
    };
  } catch (err) {
    throw new Error(
      `Cannot read the event at position ${row.globalPosition}: ${reason(err)}`,
      {
        cause: err,
      },
    );
  }
}

function liveEventFilter(
  kinds: EventKind[],
  types: string[] | undefined,
  streamId: string | undefined,
  from: number,
): (event: Envelope) => boolean {
  const kindSet = new Set(kinds);
  const typeSet = types ? new Set(types) : undefined;
  return (event) =>
    kindSet.has(event.kind) &&
    (typeSet === undefined || typeSet.has(event.type)) &&
    (streamId === undefined || event.streamId === streamId) &&
    event.position > from;
}

export class EventLog {
  readonly #store: EventLogStore;
  readonly #registry: EventRegistry;
  readonly #commands: CommandRegistry;
  readonly #subscribers = new Set<Subscriber>();
  readonly #warn: (message: string) => void;

  #lastAppend: Promise<void> = Promise.resolve();
  #following = false;
  #delivered = 0;
  #pumpQueued = false;

  constructor(options: EventLogOptions) {
    this.#store = options.store;
    this.#registry = options.registry;
    this.#commands = options.commands ?? new Map();
    this.#warn = options.warn ?? console.warn;
  }

  get subscriberCount(): number {
    return this.#subscribers.size;
  }

  #enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = this.#lastAppend.then(task);
    this.#lastAppend = result.then(
      () => {},
      () => {},
    );
    return result;
  }

  has(kind: EventKind, type: string): boolean {
    return this.definition(kind, type) !== undefined;
  }

  definition(kind: EventKind, type: string): EventDef | CommandDef | undefined {
    return kind === "command"
      ? this.#commands.get(type)
      : this.#registry.get(type);
  }

  async append(
    pending: Pending | Pending[],
    opts: AppendOptions,
  ): Promise<Envelope[]> {
    const events = Array.isArray(pending) ? pending : [pending];
    const payloads = this.#preparePayloads(events);
    const streamId = this.#streamOf(events, payloads, opts.streamId);
    return this.#enqueue(() =>
      this.#appendSerialized(events, payloads, { ...opts, streamId }),
    );
  }

  #streamOf(
    events: Pending[],
    payloads: unknown[],
    given: string | undefined,
  ): string {
    let streamId = given;
    for (const [i, { kind = "event", type }] of events.entries()) {
      const def = kind === "event" ? this.#registry.get(type) : undefined;
      const declared = def?.stream?.(payloads[i]);
      if (declared === undefined) {
        continue;
      }
      streamId ??= declared;
      if (declared !== streamId) {
        throw new Error(
          `Event "${type}" belongs to the stream "${declared}", so it cannot be appended to "${streamId}".`,
        );
      }
    }
    return streamId ?? DEFAULT_STREAM;
  }

  #preparePayloads(events: Pending[]): unknown[] {
    return events.map(({ kind = "event", type, payload }, i) => {
      const def = this.definition(kind, type);
      if (!def) {
        throw new Error(`Unknown ${kind} type: "${type}".`);
      }
      const parsed = def.schema.safeParse(payload);
      if (!parsed.success) {
        throw new Error(
          `Invalid payload for ${kind} "${type}" at index ${i}: ${reason(parsed.error)}`,
        );
      }
      return parsed.data;
    });
  }

  async #appendSerialized(
    events: Pending[],
    payloads: unknown[],
    opts: AppendOptions & { streamId: string },
  ): Promise<Envelope[]> {
    if (events.length === 0) {
      return [];
    }

    const { streamId } = opts;
    const now = new Date();
    const envelopes: Envelope[] = [];
    for (const [i, pendingEvent] of events.entries()) {
      const id = uuidv7();
      const first = i === 0;
      const causationId = first ? opts.causationId : envelopes[i - 1]!.id;
      const correlationId = first
        ? (opts.correlationId ?? id)
        : envelopes[0]!.correlationId;

      envelopes.push({
        id,
        kind: pendingEvent.kind ?? "event",
        type: pendingEvent.type,
        payload: payloads[i],
        causationId,
        correlationId,
        processManagerId: opts.processManagerId,
        runId: opts.runId,
        origin: opts.origin,
        timestamp: now,
        position: 0,
        streamId,
      });
    }

    const rows: NewEventRow[] = envelopes.map((e) => ({
      kind: e.kind,
      type: e.type,
      payload: e.payload,
      schemaVersion:
        e.kind === "event" ? this.#registry.get(e.type)?.version : undefined,
      metadata: {
        id: e.id,
        origin: e.origin,
        causationId: e.causationId,
        correlationId: e.correlationId,
        processManagerId: e.processManagerId,
        runId: e.runId,
        timestamp: e.timestamp.toISOString(),
      } satisfies EnvelopeMetadata,
    }));

    const results = await this.#store.append({
      streamId,
      expectedVersion: opts.expectedVersion,
      events: rows,
    });
    for (let i = 0; i < envelopes.length; i++) {
      envelopes[i]!.position = results[i]!.position;
      envelopes[i]!.version = results[i]!.version ?? undefined;
    }

    if (this.#following) {
      await this.#pump();
      return envelopes;
    }
    for (const envelope of envelopes) {
      this.#notify(envelope);
    }

    return envelopes;
  }

  /** Appends rows another process built, and delivers them to subscribers like this log's own. */
  async appendRows(batch: AppendToStream): Promise<AppendResult[]> {
    return this.#enqueue(async () => {
      const results = await this.#store.append(batch);
      if (this.#following) {
        await this.#pump();
        return results;
      }
      const createdAt = new Date();
      for (const [i, row] of batch.events.entries()) {
        this.#notify(
          rowToEnvelope({
            ...row,
            kind: row.kind ?? "event",
            globalPosition: results[i]!.position,
            streamId: batch.streamId ?? DEFAULT_STREAM,
            version: results[i]!.version,
            createdAt,
          }),
        );
      }
      return results;
    });
  }

  /** Writes rows copied from another log at their own positions, and delivers the ones written to subscribers. */
  async importRows(
    rows: readonly StoredEventRow[],
    write: (
      rows: readonly StoredEventRow[],
    ) => readonly StoredEventRow[] | Promise<readonly StoredEventRow[]>,
  ): Promise<void> {
    await this.#enqueue(async () => {
      for (const row of await write(rows)) {
        let envelope: Envelope;
        try {
          envelope = readable(row, this.#registry);
        } catch {
          envelope = rowToEnvelope(row);
        }
        this.#notify(envelope);
      }
    });
  }

  #notify(envelope: Envelope): void {
    for (const handler of this.#subscribers) {
      new Promise<void>((resolve) => resolve(handler(envelope))).catch(
        (err: unknown) =>
          this.#warn(
            `A subscriber failed on the "${envelope.type}" ${envelope.kind} at position ${envelope.position}: ${reason(err)}`,
          ),
      );
    }
  }

  /**
   * From now on subscribers hear every entry in the store in position order,
   * including those other processes append. Returns a function that stops it.
   */
  async follow(): Promise<() => void> {
    if (this.#following) {
      throw new Error("EventLog is already following its store.");
    }
    this.#following = true;
    await this.#enqueue(async () => {
      this.#delivered = await this.#store.head();
    });
    const unwatch =
      this.#store.watch?.(() => {
        if (this.#pumpQueued) {
          return;
        }
        this.#pumpQueued = true;
        void this.#enqueue(() => {
          this.#pumpQueued = false;
          return this.#pump();
        }).catch((err: unknown) =>
          this.#warn(`Following the event log failed: ${reason(err)}`),
        );
      }) ?? (() => {});
    return () => {
      unwatch();
      this.#following = false;
    };
  }

  async #pump(): Promise<void> {
    const rows = this.#store.read({
      fromPosition: this.#delivered,
      kinds: ["event", "command"],
    });
    for await (const row of rows) {
      if (!this.#following) {
        return;
      }
      this.#delivered = row.globalPosition;
      this.#notify(rowToEnvelope(row));
    }
  }

  subscribe(handler: Subscriber): () => void {
    this.#subscribers.add(handler);
    return () => {
      this.#subscribers.delete(handler);
    };
  }

  async readLast(type: string): Promise<Envelope | undefined> {
    const row = await this.#store.readLast(type);
    return row === undefined ? undefined : readable(row, this.#registry);
  }

  async *read(options: LogReadOptions = {}): AsyncGenerator<Envelope> {
    const kinds = options.kinds ?? DEFAULT_KINDS;
    for await (const row of this.#store.read({ ...options, kinds })) {
      yield readable(row, this.#registry);
    }
  }

  async *readThenLive(
    options: ReadThenLiveOptions = {},
  ): AsyncGenerator<Envelope> {
    if (options.signal?.aborted) {
      return;
    }

    const { fromPosition, types, streamId, signal } = options;
    const kinds = options.kinds ?? DEFAULT_KINDS;
    const from = fromPosition ?? 0;
    const liveBufferLimit =
      options.liveBufferLimit ?? DEFAULT_LIVE_BUFFER_LIMIT;
    const matches = liveEventFilter(kinds, types, streamId, from);

    const buffer: Envelope[] = [];
    let overflowed = false;
    let wake: (() => void) | undefined;

    const unsubscribe = this.subscribe((event) => {
      if (!matches(event)) {
        return;
      }
      if (buffer.length >= liveBufferLimit) {
        overflowed = true;
      } else {
        buffer.push(event);
      }
      wake?.();
      wake = undefined;
    });

    const onAbort = () => {
      wake?.();
      wake = undefined;
    };
    signal?.addEventListener("abort", onAbort);

    try {
      let lastPosition = from;

      for await (const row of this.#store.read({
        fromPosition,
        types,
        kinds,
        streamId,
      })) {
        if (signal?.aborted) {
          return;
        }
        if (overflowed) {
          throw new Error("readThenLive live buffer overflowed");
        }
        const envelope = readable(row, this.#registry);
        lastPosition = envelope.position;
        yield envelope;
      }

      options.onCaughtUp?.();

      while (true) {
        if (signal?.aborted) {
          return;
        }
        if (overflowed) {
          throw new Error("readThenLive live buffer overflowed");
        }
        if (buffer.length === 0) {
          await new Promise<void>((resolve) => {
            wake = resolve;
            if (signal?.aborted) {
              resolve();
            }
          });
          wake = undefined;
          continue;
        }
        const envelope = buffer.shift()!;
        if (envelope.position > lastPosition) {
          lastPosition = envelope.position;
          yield envelope;
        }
      }
    } finally {
      unsubscribe();
      signal?.removeEventListener("abort", onAbort);
    }
  }
}
