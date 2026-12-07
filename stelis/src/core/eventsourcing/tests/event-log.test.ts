import { beforeEach, describe, expect, test } from "vite-plus/test";
import { z } from "zod";
import {
  buildEventRegistry,
  DEFAULT_STREAM,
  event,
  type Envelope,
} from "../definitions/event.js";
import { EventLog } from "../services/event-log.js";
import { type EventLogStore } from "../ports/event-log-store.js";
import { buildCommandRegistry, command } from "../definitions/command.js";
import type {
  AppendResult,
  AppendToStream,
  NewEventRow,
  StoredEventRow,
} from "../ports/event-log-store.js";
import { MemoryStore } from "../../../testing/memory-store.js";

const OrderPlaced = event(
  "OrderPlaced",
  z.object({ orderId: z.string(), amount: z.number() }),
);
const OrderShipped = event(
  "OrderShipped",
  z.object({ orderId: z.string(), carrier: z.string() }),
);
const InvoiceSent = event("InvoiceSent", z.object({ invoiceId: z.string() }), {
  stream: ({ invoiceId }) => `invoice-${invoiceId}`,
});
const InvoicePaid = event("InvoicePaid", z.object({ invoiceId: z.string() }), {
  stream: ({ invoiceId }) => `invoice-${invoiceId}`,
});
const registry = buildEventRegistry({
  OrderPlaced,
  OrderShipped,
  InvoiceSent,
  InvoicePaid,
});

const UUID_V7 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

class StubStore implements EventLogStore {
  rows: NewEventRow[] = [];
  lastBatch?: AppendToStream;
  next = 1;
  version = 1;

  append(batch: AppendToStream): Promise<AppendResult[]> {
    this.lastBatch = batch;
    const versioned = batch.streamId !== DEFAULT_STREAM;
    const results = batch.events.map<AppendResult>(() => ({
      position: this.next++,
      version: versioned ? this.version++ : null,
    }));
    this.rows.push(...batch.events);
    return Promise.resolve(results);
  }

  async readLast(): Promise<StoredEventRow | undefined> {
    return undefined;
  }

  async head(): Promise<number> {
    return this.next - 1;
  }

  async *read(): AsyncGenerator<StoredEventRow> {}
}

let store: StubStore;
let log: EventLog;
let warnings: string[];

beforeEach(() => {
  store = new StubStore();
  warnings = [];
  log = new EventLog({
    store,
    registry,
    warn: (message) => warnings.push(message),
  });
});

function metaOf(i: number) {
  return store.rows[i]!.metadata as Record<string, unknown>;
}

describe("append stamping", () => {
  test("stamps id, timestamp and origin", async () => {
    const before = Date.now();
    const [e] = await log.append(
      OrderPlaced.create({ orderId: "o1", amount: 1 }),
      {
        origin: "cli",
      },
    );
    expect(e!.id).toMatch(UUID_V7);
    expect(e!.origin).toBe("cli");
    expect(e!.timestamp.getTime()).toBeGreaterThanOrEqual(before);
    expect(e!.position).toBe(1);
  });

  test("defaults to the unversioned $all stream", async () => {
    const [e] = await log.append(
      OrderPlaced.create({ orderId: "o1", amount: 1 }),
      {
        origin: "cli",
      },
    );
    expect(e!.streamId).toBe(DEFAULT_STREAM);
    expect(e!.version).toBeUndefined();
    expect(store.lastBatch!.streamId).toBe(DEFAULT_STREAM);
    expect(store.lastBatch!.expectedVersion).toBeUndefined();
  });

  test("stamps streamId and version, passing the expected version to the store", async () => {
    const [a, b] = await log.append(
      [
        OrderPlaced.create({ orderId: "o1", amount: 1 }),
        OrderShipped.create({ orderId: "o1", carrier: "dhl" }),
      ],
      { origin: "cli", streamId: "issue-1", expectedVersion: 0 },
    );
    expect(a!.streamId).toBe("issue-1");
    expect(b!.streamId).toBe("issue-1");
    expect(a!.version).toBe(1);
    expect(b!.version).toBe(2);
    expect(store.lastBatch!.streamId).toBe("issue-1");
    expect(store.lastBatch!.expectedVersion).toBe(0);
  });

  test("appends an event to the stream its definition gives its payload", async () => {
    const [sent] = await log.append(InvoiceSent.create({ invoiceId: "i1" }), {
      origin: "cli",
    });
    const [paid] = await log.append(InvoicePaid.create({ invoiceId: "i1" }), {
      origin: "cli",
      expectedVersion: 1,
    });
    const [other] = await log.append(InvoiceSent.create({ invoiceId: "i2" }), {
      origin: "cli",
    });
    expect(sent).toMatchObject({ streamId: "invoice-i1", version: 1 });
    expect(paid).toMatchObject({ streamId: "invoice-i1", version: 2 });
    expect(other!.streamId).toBe("invoice-i2");
    expect(store.lastBatch!.streamId).toBe("invoice-i2");
  });

  test("an event without a stream of its own joins the stream of the events appended with it", async () => {
    const [sent, shipped] = await log.append(
      [
        InvoiceSent.create({ invoiceId: "i1" }),
        OrderShipped.create({ orderId: "o1", carrier: "dhl" }),
      ],
      { origin: "cli" },
    );
    expect(sent!.streamId).toBe("invoice-i1");
    expect(shipped!.streamId).toBe("invoice-i1");
  });

  test("refuses an event on a stream other than the one its definition gives it", async () => {
    await expect(
      log.append(InvoiceSent.create({ invoiceId: "i1" }), {
        origin: "cli",
        streamId: "invoice-i2",
      }),
    ).rejects.toThrow(
      'Event "InvoiceSent" belongs to the stream "invoice-i1", so it cannot be appended to "invoice-i2".',
    );
    await expect(
      log.append(
        [
          InvoiceSent.create({ invoiceId: "i1" }),
          InvoiceSent.create({ invoiceId: "i2" }),
        ],
        { origin: "cli" },
      ),
    ).rejects.toThrow(
      'Event "InvoiceSent" belongs to the stream "invoice-i2", so it cannot be appended to "invoice-i1".',
    );
    expect(store.rows).toEqual([]);
  });

  test("root event correlates to itself and has no causation", async () => {
    const [e] = await log.append(
      OrderPlaced.create({ orderId: "o1", amount: 1 }),
      {
        origin: "cli",
      },
    );
    expect(e!.correlationId).toBe(e!.id);
    expect(e!.causationId).toBeUndefined();
    expect(metaOf(0).causationId).toBeUndefined();
  });

  test("carries opts causation, correlation, processManagerId and runId", async () => {
    const [e] = await log.append(
      OrderPlaced.create({ orderId: "o1", amount: 1 }),
      {
        origin: "process-manager:x",
        causationId: "cause-1",
        correlationId: "corr-1",
        processManagerId: "p1",
        runId: "t1",
      },
    );
    expect(e!.causationId).toBe("cause-1");
    expect(e!.correlationId).toBe("corr-1");
    expect(e!.processManagerId).toBe("p1");
    expect(e!.runId).toBe("t1");
  });

  test("multi-append chains causation and inherits correlation", async () => {
    const [a, b, c] = await log.append(
      [
        OrderPlaced.create({ orderId: "o1", amount: 1 }),
        OrderShipped.create({ orderId: "o1", carrier: "dhl" }),
        OrderShipped.create({ orderId: "o1", carrier: "ups" }),
      ],
      { origin: "cli" },
    );
    expect(a!.causationId).toBeUndefined();
    expect(b!.causationId).toBe(a!.id);
    expect(c!.causationId).toBe(b!.id);
    expect(b!.correlationId).toBe(a!.correlationId);
    expect(c!.correlationId).toBe(a!.correlationId);
    expect(a!.correlationId).toBe(a!.id);
  });

  test("multi-append inherits an explicit correlationId", async () => {
    const [a, b] = await log.append(
      [
        OrderPlaced.create({ orderId: "o1", amount: 1 }),
        OrderShipped.create({ orderId: "o1", carrier: "dhl" }),
      ],
      { origin: "cli", causationId: "root-cause", correlationId: "story-1" },
    );
    expect(a!.causationId).toBe("root-cause");
    expect(a!.correlationId).toBe("story-1");
    expect(b!.correlationId).toBe("story-1");
    expect(b!.causationId).toBe(a!.id);
  });

  test("appending an empty array returns an empty array without touching the store", async () => {
    const result = await log.append([], { origin: "cli" });
    expect(result).toEqual([]);
    expect(store.rows).toHaveLength(0);
  });

  test("writes envelope fields to metadata and type/payload to the row", async () => {
    await log.append(OrderPlaced.create({ orderId: "o1", amount: 42 }), {
      origin: "cli",
      correlationId: "corr-1",
      processManagerId: "p1",
    });
    const row = store.rows[0]!;
    expect(row.type).toBe("OrderPlaced");
    expect(row.payload).toEqual({ orderId: "o1", amount: 42 });
    const meta = metaOf(0);
    expect(meta.id).toMatch(UUID_V7);
    expect(meta.origin).toBe("cli");
    expect(meta.correlationId).toBe("corr-1");
    expect(meta.processManagerId).toBe("p1");
    expect(typeof meta.timestamp).toBe("string");
    expect(new Date(meta.timestamp as string).toISOString()).toBe(
      meta.timestamp,
    );
  });
});

describe("append validation", () => {
  test("throws on an unknown event type", async () => {
    await expect(
      log.append({ type: "Nope", payload: {} }, { origin: "cli" }),
    ).rejects.toThrow(/Unknown event type/);
    expect(store.rows).toHaveLength(0);
  });

  test("re-parses the payload and throws on a bad one, with batch context", async () => {
    await expect(
      log.append(
        { type: "OrderPlaced", payload: { orderId: "o1", amount: "nope" } },
        { origin: "cli" },
      ),
    ).rejects.toThrow(/Invalid payload for event "OrderPlaced" at index 0/);
    expect(store.rows).toHaveLength(0);
  });

  test("reports the failing index in a multi-event append", async () => {
    await expect(
      log.append(
        [
          OrderPlaced.create({ orderId: "o1", amount: 1 }),
          { type: "OrderShipped", payload: { orderId: "o1" } },
        ],
        { origin: "cli" },
      ),
    ).rejects.toThrow(/Invalid payload for event "OrderShipped" at index 1/);
    expect(store.rows).toHaveLength(0);
  });
});

describe("subscribe", () => {
  test("fans out committed events in position order", async () => {
    const seen: Envelope[] = [];
    log.subscribe((e) => seen.push(e));
    await log.append(
      [
        OrderPlaced.create({ orderId: "o1", amount: 1 }),
        OrderShipped.create({ orderId: "o1", carrier: "dhl" }),
      ],
      { origin: "cli" },
    );
    expect(seen.map((e) => e.type)).toEqual(["OrderPlaced", "OrderShipped"]);
    expect(seen.map((e) => e.position)).toEqual([1, 2]);
  });

  test("unsubscribe stops delivery", async () => {
    const seen: Envelope[] = [];
    const off = log.subscribe((e) => seen.push(e));
    off();
    await log.append(OrderPlaced.create({ orderId: "o1", amount: 1 }), {
      origin: "cli",
    });
    expect(seen).toHaveLength(0);
  });

  test("a throwing subscriber doesn't fail append, and other handlers/envelopes still get delivered", async () => {
    const seen: Envelope[] = [];
    log.subscribe(() => {
      throw new Error("boom");
    });
    log.subscribe((e) => seen.push(e));

    const envelopes = await log.append(
      [
        OrderPlaced.create({ orderId: "o1", amount: 1 }),
        OrderShipped.create({ orderId: "o1", carrier: "dhl" }),
      ],
      { origin: "cli" },
    );

    expect(envelopes).toHaveLength(2);
    expect(seen.map((e) => e.type)).toEqual(["OrderPlaced", "OrderShipped"]);
    await Promise.resolve();
    expect(warnings).toEqual([
      'A subscriber failed on the "OrderPlaced" event at position 1: boom',
      'A subscriber failed on the "OrderShipped" event at position 2: boom',
    ]);
  });

  test("an async subscriber that rejects doesn't fail append, and is reported", async () => {
    log.subscribe(async () => {
      throw new Error("async boom");
    });
    await expect(
      log.append(OrderPlaced.create({ orderId: "o1", amount: 1 }), {
        origin: "cli",
      }),
    ).resolves.toHaveLength(1);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(warnings).toEqual([
      'A subscriber failed on the "OrderPlaced" event at position 1: async boom',
    ]);
  });

  test("serializes concurrent appends so subscribers see position order even if the store resolves out of order", async () => {
    class OutOfOrderStore implements EventLogStore {
      rows: NewEventRow[] = [];
      next = 1;
      #delays: number[];

      constructor(delays: number[]) {
        this.#delays = delays;
      }

      async append(batch: AppendToStream): Promise<AppendResult[]> {
        const delay = this.#delays.shift() ?? 0;
        if (delay > 0) {
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
        const results = batch.events.map<AppendResult>(() => ({
          position: this.next++,
          version: null,
        }));
        this.rows.push(...batch.events);
        return results;
      }

      async readLast(): Promise<StoredEventRow | undefined> {
        return undefined;
      }

      async head(): Promise<number> {
        return this.next - 1;
      }

      async *read(): AsyncGenerator<StoredEventRow> {}
    }

    const raceStore = new OutOfOrderStore([20, 0]);
    const raceLog = new EventLog({ store: raceStore, registry });
    const seen: number[] = [];
    raceLog.subscribe((e) => seen.push(e.position));

    const first = raceLog.append(
      OrderPlaced.create({ orderId: "o1", amount: 1 }),
      {
        origin: "cli",
      },
    );
    const second = raceLog.append(
      OrderPlaced.create({ orderId: "o2", amount: 2 }),
      {
        origin: "cli",
      },
    );
    await Promise.all([first, second]);

    expect(seen).toEqual([1, 2]);
  });
});

describe("readThenLive", () => {
  test("returns immediately when the signal is already aborted, without querying the store", async () => {
    let readCalls = 0;
    const trackingStore: EventLogStore = {
      append: (batch) => store.append(batch),
      readLast: () => store.readLast(),
      head: () => store.head(),
      read: () => {
        readCalls++;
        return (async function* (): AsyncGenerator<StoredEventRow> {})();
      },
    };
    const trackingLog = new EventLog({ store: trackingStore, registry });

    const controller = new AbortController();
    controller.abort();
    const result = await trackingLog
      .readThenLive({ signal: controller.signal })
      .next();

    expect(result.done).toBe(true);
    expect(readCalls).toBe(0);
  });

  test("announces the switch to live after the last replayed event", async () => {
    const memStore = new MemoryStore();
    const memLog = new EventLog({ store: memStore, registry });
    await memLog.append(OrderPlaced.create({ orderId: "o1", amount: 1 }), {
      origin: "cli",
    });

    const order: string[] = [];
    const controller = new AbortController();
    const iter = memLog.readThenLive({
      signal: controller.signal,
      onCaughtUp: () => order.push("caught-up"),
    });

    order.push(`replayed ${(await iter.next()).value!.position}`);
    expect(order).toEqual(["replayed 1"]);

    const pending = iter.next();
    await memLog.append(
      OrderShipped.create({ orderId: "o1", carrier: "dhl" }),
      { origin: "cli" },
    );
    order.push(`live ${(await pending).value!.position}`);

    expect(order).toEqual(["replayed 1", "caught-up", "live 2"]);
    controller.abort();
  });

  test("a live event also seen in a later replay page is delivered once, not duplicated or dropped", async () => {
    const memStore = new MemoryStore();
    const memLog = new EventLog({ store: memStore, registry });
    await memLog.append(OrderPlaced.create({ orderId: "o1", amount: 1 }), {
      origin: "cli",
    });

    const controller = new AbortController();
    const iter = memLog.readThenLive({ signal: controller.signal });

    const r1 = await iter.next();
    expect(r1.value!.position).toBe(1);

    await memLog.append(
      OrderShipped.create({ orderId: "o1", carrier: "dhl" }),
      {
        origin: "cli",
      },
    );

    const r2 = await iter.next();
    expect(r2.value!.position).toBe(2);

    const r3Promise = iter.next();
    await memLog.append(
      OrderShipped.create({ orderId: "o1", carrier: "ups" }),
      {
        origin: "cli",
      },
    );
    const r3 = await r3Promise;
    expect(r3.value!.position).toBe(3);

    controller.abort();
  });

  test("throws and unsubscribes when the live buffer overflows", async () => {
    const memStore = new MemoryStore();
    const memLog = new EventLog({ store: memStore, registry });
    await memLog.append(OrderPlaced.create({ orderId: "o1", amount: 1 }), {
      origin: "cli",
    });

    const before = memLog.subscriberCount;
    const iter = memLog.readThenLive({ liveBufferLimit: 2 });

    const r1 = await iter.next();
    expect(r1.value!.position).toBe(1);

    for (const orderId of ["o2", "o3", "o4"]) {
      await memLog.append(OrderPlaced.create({ orderId, amount: 1 }), {
        origin: "cli",
      });
    }

    await expect(iter.next()).rejects.toThrow(/live buffer overflowed/);
    expect(memLog.subscriberCount).toBe(before);
  });

  test("early break from the iteration unsubscribes (no subscriber leak)", async () => {
    const memStore = new MemoryStore();
    const memLog = new EventLog({ store: memStore, registry });
    await memLog.append(OrderPlaced.create({ orderId: "o1", amount: 1 }), {
      origin: "cli",
    });

    const before = memLog.subscriberCount;
    const controller = new AbortController();
    const iter = memLog.readThenLive({ signal: controller.signal });

    for await (const e of iter) {
      expect(e.position).toBe(1);
      break;
    }

    expect(memLog.subscriberCount).toBe(before);
  });
});

describe("commands", () => {
  const Summarize = command("Summarize", z.object({ scope: z.string() }));
  const commands = buildCommandRegistry({ Summarize });

  beforeEach(() => {
    store = new StubStore();
    log = new EventLog({ store, registry, commands });
  });

  test("resolves a command against the command registry and stamps its kind", async () => {
    const [c] = await log.append(Summarize.create({ scope: "all" }), {
      origin: "http",
    });
    expect(c!.kind).toBe("command");
    expect(c!.type).toBe("Summarize");
    expect(store.rows[0]!.kind).toBe("command");
  });

  test("an event append stays an event", async () => {
    const [e] = await log.append(
      OrderPlaced.create({ orderId: "o1", amount: 1 }),
      {
        origin: "cli",
      },
    );
    expect(e!.kind).toBe("event");
    expect(store.rows[0]!.kind).toBe("event");
  });

  test("refuses a command the registry does not know", async () => {
    await expect(
      log.append(
        { kind: "command", type: "Nope", payload: {} },
        { origin: "http" },
      ),
    ).rejects.toThrow('Unknown command type: "Nope"');
  });

  test("a command's name does not resolve as an event, nor an event's as a command", async () => {
    await expect(
      log.append(
        { type: "Summarize", payload: { scope: "all" } },
        { origin: "http" },
      ),
    ).rejects.toThrow('Unknown event type: "Summarize"');
    await expect(
      log.append(
        {
          kind: "command",
          type: "OrderPlaced",
          payload: { orderId: "o1", amount: 1 },
        },
        { origin: "http" },
      ),
    ).rejects.toThrow('Unknown command type: "OrderPlaced"');
  });
});

describe("reading by kind", () => {
  const Summarize = command("Summarize", z.object({}));
  const commands = buildCommandRegistry({ Summarize });
  let memory: MemoryStore;

  beforeEach(async () => {
    memory = new MemoryStore();
    log = new EventLog({ store: memory, registry, commands });
    await log.append(OrderPlaced.create({ orderId: "o1", amount: 1 }), {
      origin: "cli",
    });
    await log.append(Summarize.create({}), { origin: "http" });
    await log.append(OrderShipped.create({ orderId: "o1", carrier: "ups" }), {
      origin: "cli",
    });
  });

  const types = async (iter: AsyncGenerator<Envelope>) => {
    const out: string[] = [];
    for await (const e of iter) {
      out.push(e.type);
    }
    return out;
  };

  test("read defaults to events only", async () => {
    expect(await types(log.read())).toEqual(["OrderPlaced", "OrderShipped"]);
  });

  test("read selects commands alone, or both, or nothing", async () => {
    expect(await types(log.read({ kinds: ["command"] }))).toEqual([
      "Summarize",
    ]);
    expect(await types(log.read({ kinds: ["event", "command"] }))).toEqual([
      "OrderPlaced",
      "Summarize",
      "OrderShipped",
    ]);
    expect(await types(log.read({ kinds: [] }))).toEqual([]);
  });

  test("readThenLive filters the live tail by kind as well", async () => {
    const controller = new AbortController();
    const seen: string[] = [];
    const reading = (async () => {
      for await (const e of log.readThenLive({ signal: controller.signal })) {
        seen.push(e.type);
      }
    })();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await log.append(Summarize.create({}), { origin: "http" });
    await log.append(OrderPlaced.create({ orderId: "o2", amount: 2 }), {
      origin: "cli",
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.abort();
    await reading;
    expect(seen).toEqual(["OrderPlaced", "OrderShipped", "OrderPlaced"]);
  });
});

describe("follow", () => {
  test("subscribers hear what another log appends to the same store, in position order", async () => {
    const shared = new MemoryStore();
    const here = new EventLog({ store: shared, registry });
    const there = new EventLog({ store: shared, registry });
    await here.append(OrderPlaced.create({ orderId: "before", amount: 1 }), {
      origin: "cli",
    });
    const unfollow = await here.follow();
    const seen: number[] = [];
    here.subscribe((entry) => seen.push(entry.position));

    await there.append(OrderPlaced.create({ orderId: "o1", amount: 1 }), {
      origin: "cli",
    });
    const [own] = await here.append(
      OrderShipped.create({ orderId: "o1", carrier: "ups" }),
      {
        origin: "cli",
      },
    );
    await there.append(OrderPlaced.create({ orderId: "o2", amount: 2 }), {
      origin: "cli",
    });
    for (let i = 0; i < 10 && seen.length < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    expect(seen).toEqual([2, 3, 4]);
    expect(own!.position).toBe(3);
    unfollow();
  });

  test("an append resolves after the log's own subscribers heard it", async () => {
    const shared = new MemoryStore();
    const here = new EventLog({ store: shared, registry });
    const unfollow = await here.follow();
    const seen: string[] = [];
    here.subscribe((entry) => seen.push(entry.type));

    await here.append(OrderPlaced.create({ orderId: "o1", amount: 1 }), {
      origin: "cli",
    });

    expect(seen).toEqual(["OrderPlaced"]);
    unfollow();
  });

  test("an append fails when the log cannot read what it delivers", async () => {
    const shared = new UnreadableStore();
    const here = new EventLog({ store: shared, registry });
    const unfollow = await here.follow();
    shared.broken = true;

    await expect(
      here.append(OrderPlaced.create({ orderId: "o1", amount: 1 }), {
        origin: "cli",
      }),
    ).rejects.toThrow("The store cannot be read.");
    unfollow();
  });

  test("a failure to deliver what another log appended is reported", async () => {
    const shared = new UnreadableStore();
    const warned: string[] = [];
    const here = new EventLog({
      store: shared,
      registry,
      warn: (message) => warned.push(message),
    });
    const there = new EventLog({ store: shared, registry });
    const unfollow = await here.follow();
    shared.broken = true;

    await there.append(OrderPlaced.create({ orderId: "o1", amount: 1 }), {
      origin: "cli",
    });
    for (let i = 0; i < 10 && warned.length === 0; i++) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    expect(warned).toEqual([
      "Following the event log failed: The store cannot be read.",
    ]);
    unfollow();
  });
});

class UnreadableStore extends MemoryStore {
  broken = false;

  override async *read(
    ...args: Parameters<MemoryStore["read"]>
  ): AsyncGenerator<StoredEventRow> {
    if (this.broken) {
      throw new Error("The store cannot be read.");
    }
    yield* super.read(...args);
  }
}
