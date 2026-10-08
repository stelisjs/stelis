// The log every participant reads and writes: it stamps the envelope on append,
// validates against the registry, replays history, and fans committed events out
// to live subscribers.

import { uuidv7 } from "uuidv7";
import type { CommandDef, CommandRegistry, Pending } from "./command.js";
import {
  DEFAULT_STREAM,
  type Envelope,
  type EventDef,
  type EventKind,
  type EventRegistry,
} from "./event.js";
import type {
  AppendResult,
  AppendToStream,
  ExpectedVersion,
  NewEventRow,
  ReadOptions,
  StoredEventRow,
} from "./event-store.js";
import { reason } from "../client/http.js";
import {
  holdsSecret,
  parseWithSecrets,
  resolveHeldSecrets,
  resolveSecrets,
  storedSecrets,
  storeSecrets,
  type SecretManager,
  type SecretMemo,
} from "./secret-ref.js";
import type { LocatedSecret } from "./secret.js";
import type { z } from "zod";

// The subset of EventStore that EventLog depends on. Typing against this rather
// than the concrete class lets callers (and tests) supply any conforming store.
export interface EventLogStore {
  append(batch: AppendToStream): Promise<AppendResult[]>;
  read(options?: ReadOptions): AsyncGenerator<StoredEventRow>;
  readLast(type: string): Promise<StoredEventRow | undefined>;
}

export interface EventLogOptions {
  store: EventLogStore;
  registry: EventRegistry;
  commands?: CommandRegistry;
  secrets?: SecretManager;
}

export interface AppendOptions {
  origin: string;
  causationId?: string;
  correlationId?: string;
  workflowId?: string;
  taskId?: string;
  // Stream to append to. Omitted targets the unversioned `$all` stream.
  streamId?: string;
  // Optimistic concurrency check against the stream's current version;
  // defaults to "any" (no check). Only meaningful with a `streamId`.
  expectedVersion?: ExpectedVersion;
  // For payloads from HTTP, MCP or a saved trigger: one naming a stored secret is refused.
  external?: boolean;
}

export interface LogReadOptions {
  fromPosition?: number;
  types?: string[];
  streamId?: string;
  correlationId?: string;
  // Defaults to events only, so a projection never meets a command unless it asks.
  kinds?: EventKind[];
}

const DEFAULT_KINDS: EventKind[] = ["event"];

export interface ReadThenLiveOptions extends Omit<LogReadOptions, "correlationId"> {
  signal?: AbortSignal;
  // Cap on live events buffered during the replay-to-live bridge. See
  // `readThenLive` for what happens on overflow.
  liveBufferLimit?: number;
  // Called once when history is exhausted and delivery switches to live. Nothing
  // in the events marks that boundary, so a consumer showing a loading state
  // until it is caught up cannot find it without this.
  onCaughtUp?: () => void;
}

export type Subscriber = (event: Envelope) => void;

// Envelope fields persisted alongside type/payload in the store's jsonb metadata
// column. `timestamp` is serialised as an ISO string and revived to Date on read.
interface EnvelopeMetadata {
  id: string;
  origin: string;
  causationId?: string;
  correlationId: string;
  workflowId?: string;
  taskId?: string;
  timestamp: string;
}

function rowToEnvelope(row: StoredEventRow): Envelope {
  // Trusts the shape of `row.metadata`; only this module ever writes it.
  const meta = row.metadata as EnvelopeMetadata;
  return {
    id: meta.id,
    kind: row.kind,
    type: row.type,
    payload: row.payload,
    causationId: meta.causationId,
    correlationId: meta.correlationId,
    workflowId: meta.workflowId,
    taskId: meta.taskId,
    origin: meta.origin,
    timestamp: new Date(meta.timestamp),
    position: row.globalPosition,
    streamId: row.streamId,
    version: row.version ?? undefined,
  };
}

export class EventLog {
  readonly #store: EventLogStore;
  readonly #registry: EventRegistry;
  readonly #commands: CommandRegistry;
  readonly #secrets: SecretManager;
  readonly #subscribers = new Set<Subscriber>();

  // Tail of the append queue: the most recently enqueued append (see
  // `#enqueue`). Serialization guarantees subscribers see events in position
  // order even when two `append()` calls race on the store.
  #lastAppend: Promise<void> = Promise.resolve();

  constructor(options: EventLogOptions) {
    this.#store = options.store;
    this.#registry = options.registry;
    this.#commands = options.commands ?? new Map();
    this.#secrets = options.secrets ?? {};
  }

  // Number of live subscribers currently attached (readThenLive counts as one
  // while it's replaying/streaming). Useful for diagnostics and tests.
  get subscriberCount(): number {
    return this.#subscribers.size;
  }

  // Runs `task` only after every previously-queued task has settled, so
  // appends execute one at a time in call order. Returns `task`'s result; the
  // queue advances whether it resolves or rejects, so one failed append never
  // jams the ones behind it.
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
    return kind === "command" ? this.#commands.get(type) : this.#registry.get(type);
  }

  // Secret manager calls run before queueing, so they hold up only their own
  // append; an append without them queues in call order.
  async append(pending: Pending | Pending[], opts: AppendOptions): Promise<Envelope[]> {
    const events = Array.isArray(pending) ? pending : [pending];
    const payloads = this.#preparePayloads(events, opts.external ?? false);
    return payloads instanceof Promise
      ? payloads.then((ready) => this.#enqueue(() => this.#appendSerialized(events, ready, opts)))
      : this.#enqueue(() => this.#appendSerialized(events, payloads, opts));
  }

  #preparePayloads(events: Pending[], external: boolean): unknown[] | Promise<unknown[]> {
    const schemas = events.map(({ kind = "event", type, payload }, i) => {
      const def = this.definition(kind, type);
      if (!def) throw new Error(`Unknown ${kind} type: "${type}".`);
      if (external && storedSecrets(def.schema, payload).length > 0) {
        throw new Error(
          `${kind === "command" ? "Command" : "Event"} "${type}" at index ${i} names a stored secret. ` +
            `From outside the project's code a secret field takes the value itself.`,
        );
      }
      return def.schema;
    });
    const valid = (i: number, parsed: z.ZodSafeParseResult<unknown>) => {
      if (parsed.success) return parsed.data;
      const { kind = "event", type } = events[i]!;
      throw new Error(
        `Invalid payload for ${kind} "${type}" at index ${i}: ${reason(parsed.error)}`,
      );
    };
    if (!events.some((e, i) => holdsSecret(schemas[i]!, e.payload))) {
      return events.map((e, i) => valid(i, schemas[i]!.safeParse(e.payload)));
    }
    return (async () => {
      const parsed: unknown[] = [];
      for (const [i, e] of events.entries())
        parsed.push(valid(i, await this.parsePayload(schemas[i]!, e.payload)));
      // Every payload in the batch is valid before any secret is stored.
      const stored: unknown[] = [];
      for (const [i, payload] of parsed.entries())
        stored.push(await storeSecrets(schemas[i]!, payload, this.#secrets));
      return stored;
    })();
  }

  // Stamps an envelope on each event, persists the batch atomically, then fans
  // out the committed events to live subscribers in position order.
  async #appendSerialized(
    events: Pending[],
    payloads: unknown[],
    opts: AppendOptions,
  ): Promise<Envelope[]> {
    if (events.length === 0) return [];

    const streamId = opts.streamId ?? DEFAULT_STREAM;
    const now = new Date();
    const envelopes: Envelope[] = [];
    for (const [i, pendingEvent] of events.entries()) {
      const id = uuidv7();
      const first = i === 0;
      // Within a batch each event is caused by the one before it, and the whole
      // batch belongs to the first event's story.
      const causationId = first ? opts.causationId : envelopes[i - 1]!.id;
      const correlationId = first ? (opts.correlationId ?? id) : envelopes[0]!.correlationId;

      envelopes.push({
        id,
        kind: pendingEvent.kind ?? "event",
        type: pendingEvent.type,
        payload: payloads[i],
        causationId,
        correlationId,
        workflowId: opts.workflowId,
        taskId: opts.taskId,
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
      metadata: {
        id: e.id,
        origin: e.origin,
        causationId: e.causationId,
        correlationId: e.correlationId,
        workflowId: e.workflowId,
        taskId: e.taskId,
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

    for (const envelope of envelopes) {
      for (const handler of this.#subscribers) {
        try {
          // Events are already committed by this point, so a subscriber that
          // throws (or returns a rejecting promise) must not fail `append`,
          // and must not stop remaining handlers or remaining envelopes from
          // being delivered, so it's swallowed here rather than rethrown.
          Promise.resolve(handler(envelope)).catch(() => {});
        } catch {
          // Synchronous throw from `handler` itself; same reasoning as above.
        }
      }
    }

    return envelopes;
  }

  // Live-only, in-process delivery. Returns an unsubscribe function.
  subscribe(handler: Subscriber): () => void {
    this.#subscribers.add(handler);
    return () => {
      this.#subscribers.delete(handler);
    };
  }

  parsePayload(schema: z.ZodType, payload: unknown): Promise<z.ZodSafeParseResult<unknown>> {
    return parseWithSecrets(schema, payload, this.#secrets);
  }

  // Never for an event bound for the API or a UI: the result carries the secrets.
  resolveSecrets(envelope: Envelope, memo?: SecretMemo): Envelope | Promise<Envelope> {
    const def = this.definition(envelope.kind, envelope.type);
    if (def === undefined) return envelope;
    const resolved = resolveSecrets(def.schema, envelope.payload, this.#secrets, memo);
    return resolved instanceof Promise
      ? resolved.then((payload) => ({ ...envelope, payload }))
      : envelope;
  }

  storedSecrets(envelope: Envelope): LocatedSecret[] {
    const def = this.definition(envelope.kind, envelope.type);
    return def === undefined ? [] : storedSecrets(def.schema, envelope.payload);
  }

  resolveHeldSecrets<T>(state: T, refs: ReadonlyMap<object, z.ZodType>): Promise<T> {
    return resolveHeldSecrets(state, refs, this.#secrets);
  }

  async readLast(type: string): Promise<Envelope | undefined> {
    const row = await this.#store.readLast(type);
    return row === undefined ? undefined : rowToEnvelope(row);
  }

  async *read(options: LogReadOptions = {}): AsyncGenerator<Envelope> {
    const kinds = options.kinds ?? DEFAULT_KINDS;
    for await (const row of this.#store.read({ ...options, kinds })) {
      yield rowToEnvelope(row);
    }
  }

  // History followed by a switchover to live events. Subscribes before
  // replaying so nothing committed during the read is lost, buffers live events
  // during replay, then dedups by position (only positions past the last one
  // replayed are yielded) to bridge the two streams without gaps or duplicates.
  //
  // The live buffer is bounded (`liveBufferLimit`): a consumer that abandons the
  // iterator without aborting or fully consuming it (which would run the cleanup
  // in `finally`) leaves the subscriber attached, and a consumer slower than the
  // append rate can't drain fast enough. Either way the buffer would grow
  // without limit. On overflow the generator throws rather than dropping events,
  // since a silent gap in an event stream is worse than a surfaced failure.
  // Callers should abort via `signal` or fully consume the iterator when done.
  async *readThenLive(options: ReadThenLiveOptions = {}): AsyncGenerator<Envelope> {
    // Bail before subscribing or touching the store at all if the signal is
    // already aborted, so callers that race an abort don't pay for a query.
    if (options.signal?.aborted) return;

    const { fromPosition, types, streamId, signal } = options;
    const kinds = options.kinds ?? DEFAULT_KINDS;
    const kindSet = new Set(kinds);
    const typeSet = types ? new Set(types) : undefined;
    const from = fromPosition ?? 0;
    const liveBufferLimit = options.liveBufferLimit ?? 10_000;

    const buffer: Envelope[] = [];
    let overflowed = false;
    let wake: (() => void) | undefined;

    const unsubscribe = this.subscribe((event) => {
      if (!kindSet.has(event.kind)) return;
      if (typeSet && !typeSet.has(event.type)) return;
      if (streamId !== undefined && event.streamId !== streamId) return;
      if (event.position <= from) return;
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
        if (signal?.aborted) return;
        if (overflowed) throw new Error("readThenLive live buffer overflowed");
        const envelope = rowToEnvelope(row);
        lastPosition = envelope.position;
        yield envelope;
      }

      options.onCaughtUp?.();

      while (true) {
        if (signal?.aborted) return;
        if (overflowed) throw new Error("readThenLive live buffer overflowed");
        if (buffer.length === 0) {
          await new Promise<void>((resolve) => {
            wake = resolve;
            if (signal?.aborted) resolve();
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
