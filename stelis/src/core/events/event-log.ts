import { uuidv7 } from "uuidv7";
import type { CommandDef, CommandRegistry, Pending } from "./command.js";
import {
  DEFAULT_STREAM,
  type Envelope,
  type EventDef,
  type EventKind,
  type EventRegistry,
} from "./event.js";
import type { EventLogStore, ExpectedVersion, NewEventRow, StoredEventRow } from "./ports.js";
import { reason } from "../../shared/reason.js";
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
  processManagerId?: string;
  runId?: string;
  streamId?: string;
  expectedVersion?: ExpectedVersion;
  external?: boolean;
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

export interface ReadThenLiveOptions extends Omit<LogReadOptions, "correlationId"> {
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

function notifyIgnoringFailure(handler: Subscriber, envelope: Envelope): void {
  new Promise<void>((resolve) => resolve(handler(envelope))).catch(() => {});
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
  readonly #secrets: SecretManager;
  readonly #subscribers = new Set<Subscriber>();

  #lastAppend: Promise<void> = Promise.resolve();

  constructor(options: EventLogOptions) {
    this.#store = options.store;
    this.#registry = options.registry;
    this.#commands = options.commands ?? new Map();
    this.#secrets = options.secrets ?? {};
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
    return kind === "command" ? this.#commands.get(type) : this.#registry.get(type);
  }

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
      if (!def) {
        throw new Error(`Unknown ${kind} type: "${type}".`);
      }
      if (external && storedSecrets(def.schema, payload).length > 0) {
        throw new Error(
          `${kind === "command" ? "Command" : "Event"} "${type}" at index ${i} names a stored secret. ` +
            `From outside the project's code a secret field takes the value itself.`,
        );
      }
      return def.schema;
    });
    const valid = (i: number, parsed: z.ZodSafeParseResult<unknown>) => {
      if (parsed.success) {
        return parsed.data;
      }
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
      for (const [i, e] of events.entries()) {
        parsed.push(valid(i, await this.parsePayload(schemas[i]!, e.payload)));
      }
      const stored: unknown[] = [];
      for (const [i, payload] of parsed.entries()) {
        stored.push(await storeSecrets(schemas[i]!, payload, this.#secrets));
      }
      return stored;
    })();
  }

  async #appendSerialized(
    events: Pending[],
    payloads: unknown[],
    opts: AppendOptions,
  ): Promise<Envelope[]> {
    if (events.length === 0) {
      return [];
    }

    const streamId = opts.streamId ?? DEFAULT_STREAM;
    const now = new Date();
    const envelopes: Envelope[] = [];
    for (const [i, pendingEvent] of events.entries()) {
      const id = uuidv7();
      const first = i === 0;
      const causationId = first ? opts.causationId : envelopes[i - 1]!.id;
      const correlationId = first ? (opts.correlationId ?? id) : envelopes[0]!.correlationId;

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

    for (const envelope of envelopes) {
      for (const handler of this.#subscribers) {
        notifyIgnoringFailure(handler, envelope);
      }
    }

    return envelopes;
  }

  subscribe(handler: Subscriber): () => void {
    this.#subscribers.add(handler);
    return () => {
      this.#subscribers.delete(handler);
    };
  }

  parsePayload(schema: z.ZodType, payload: unknown): Promise<z.ZodSafeParseResult<unknown>> {
    return parseWithSecrets(schema, payload, this.#secrets);
  }

  resolveSecrets(envelope: Envelope, memo?: SecretMemo): Envelope | Promise<Envelope> {
    const def = this.definition(envelope.kind, envelope.type);
    if (def === undefined) {
      return envelope;
    }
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

  async *readThenLive(options: ReadThenLiveOptions = {}): AsyncGenerator<Envelope> {
    if (options.signal?.aborted) {
      return;
    }

    const { fromPosition, types, streamId, signal } = options;
    const kinds = options.kinds ?? DEFAULT_KINDS;
    const from = fromPosition ?? 0;
    const liveBufferLimit = options.liveBufferLimit ?? DEFAULT_LIVE_BUFFER_LIMIT;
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
        const envelope = rowToEnvelope(row);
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
