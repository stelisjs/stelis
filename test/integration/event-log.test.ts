import { afterAll, afterEach, beforeEach, describe, expect, test } from "vitest";
import { Pool } from "pg";
import { z } from "zod";
import { buildEventRegistry, event, type Envelope } from "../../src/event.js";
import { ConcurrencyError, EventStore } from "../../src/event-store.js";
import { EventLog } from "../../src/event-log.js";

const connectionString =
  process.env.DATABASE_URL ?? "postgres://orchid:orchid@localhost:5432/orchid";

const pool = new Pool({ connectionString });

const Counted = event("Counted", z.object({ n: z.number() }));
const Other = event("Other", z.object({ n: z.number() }));
const registry = buildEventRegistry({ Counted, Other });

let schema: string;
let store: EventStore;
let log: EventLog;
let counter = 0;

beforeEach(async () => {
  schema = `test_el_${process.pid}_${counter++}`;
  await pool.query(`drop schema if exists "${schema}" cascade`);
  store = new EventStore(pool, { schema });
  await store.ensureSchema();
  log = new EventLog({ store, registry });
});

afterEach(async () => {
  await pool.query(`drop schema if exists "${schema}" cascade`);
});

afterAll(async () => {
  await pool.end();
});

function counted(n: number) {
  return Counted.create({ n });
}

async function take(
  iter: AsyncGenerator<Envelope>,
  n: number,
): Promise<Envelope[]> {
  const out: Envelope[] = [];
  for await (const e of iter) {
    out.push(e);
    if (out.length >= n) break;
  }
  return out;
}

describe("subscribe", () => {
  test("receives appended events in order with revived envelopes", async () => {
    const seen: Envelope[] = [];
    log.subscribe((e) => seen.push(e));

    await log.append([counted(0), counted(1)], {
      origin: "cli",
      correlationId: "corr",
    });
    await log.append(counted(2), { origin: "cli", correlationId: "corr" });

    expect(seen.map((e) => (e.payload as { n: number }).n)).toEqual([0, 1, 2]);
    expect(seen.map((e) => e.position)).toEqual([1, 2, 3]);
    expect(seen[1]!.causationId).toBe(seen[0]!.id);
    expect(seen.every((e) => e.correlationId === "corr")).toBe(true);
  });
});

describe("stream versioning", () => {
  test("stamps 1-based versions on a named stream and enforces expected version", async () => {
    const first = await log.append([counted(0), counted(1)], {
      origin: "cli",
      streamId: "issue-1",
      expectedVersion: 0,
    });
    expect(first.map((e) => e.version)).toEqual([1, 2]);
    expect(first.every((e) => e.streamId === "issue-1")).toBe(true);

    const second = await log.append(counted(2), {
      origin: "cli",
      streamId: "issue-1",
      expectedVersion: 2,
    });
    expect(second[0]!.version).toBe(3);

    const history: Envelope[] = [];
    for await (const e of log.read()) history.push(e);
    expect(history.map((e) => e.version)).toEqual([1, 2, 3]);
  });

  test("rejects a stale expected version", async () => {
    await log.append(counted(0), {
      origin: "cli",
      streamId: "issue-1",
      expectedVersion: 0,
    });
    await expect(
      log.append(counted(1), {
        origin: "cli",
        streamId: "issue-1",
        expectedVersion: 0,
      }),
    ).rejects.toBeInstanceOf(ConcurrencyError);
  });

  test("leaves the default stream unversioned", async () => {
    const [e] = await log.append(counted(0), { origin: "cli" });
    expect(e!.streamId).toBe("$all");
    expect(e!.version).toBeUndefined();
  });
});

describe("read", () => {
  test("maps stored rows back to envelopes", async () => {
    const appended = await log.append([counted(0), counted(1)], {
      origin: "feeder:x",
      pipelineId: "p1",
    });

    const history: Envelope[] = [];
    for await (const e of log.read()) history.push(e);

    expect(history).toHaveLength(2);
    expect(history[0]!.id).toBe(appended[0]!.id);
    expect(history[0]!.type).toBe("Counted");
    expect(history[0]!.payload).toEqual({ n: 0 });
    expect(history[0]!.origin).toBe("feeder:x");
    expect(history[0]!.pipelineId).toBe("p1");
    expect(history[0]!.correlationId).toBe(appended[0]!.id);
    expect(history[0]!.causationId).toBeUndefined();
    expect(history[0]!.timestamp).toBeInstanceOf(Date);
    expect(history[0]!.position).toBe(1);
  });

  test("applies the types filter", async () => {
    await log.append(
      [counted(0), Other.create({ n: 1 }), counted(2)],
      { origin: "cli" },
    );
    const kept: Envelope[] = [];
    for await (const e of log.read({ types: ["Counted"] })) kept.push(e);
    expect(kept.map((e) => (e.payload as { n: number }).n)).toEqual([0, 2]);
  });
});

describe("readThenLive", () => {
  test("delivers history then live with no gap or duplicate", async () => {
    await log.append([counted(0), counted(1), counted(2)], { origin: "cli" });

    const controller = new AbortController();
    const iter = log.readThenLive({ signal: controller.signal });

    const collected: Envelope[] = [];
    for await (const e of iter) {
      collected.push(e);
      // Append more mid-stream: once during replay/handoff, once after.
      if (collected.length === 2) {
        await log.append([counted(3), counted(4)], { origin: "cli" });
      }
      if (collected.length === 5) {
        await log.append(counted(5), { origin: "cli" });
      }
      if (collected.length >= 6) break;
    }
    controller.abort();

    const positions = collected.map((e) => e.position);
    expect(positions).toEqual([1, 2, 3, 4, 5, 6]);
    expect(new Set(positions).size).toBe(positions.length);
    expect(collected.map((e) => (e.payload as { n: number }).n)).toEqual([
      0, 1, 2, 3, 4, 5,
    ]);
  });

  test("respects the types filter across history and live", async () => {
    await log.append([counted(0), Other.create({ n: 1 })], { origin: "cli" });

    const controller = new AbortController();
    const iter = log.readThenLive({
      types: ["Counted"],
      signal: controller.signal,
    });

    const collector = take(iter, 2);
    // Give the replay a tick to subscribe, then append live events.
    await log.append([Other.create({ n: 2 }), counted(3)], { origin: "cli" });

    const collected = await collector;
    controller.abort();

    expect(collected.map((e) => e.type)).toEqual(["Counted", "Counted"]);
    expect(collected.map((e) => (e.payload as { n: number }).n)).toEqual([0, 3]);
  });

  test("stops when the signal aborts", async () => {
    await log.append(counted(0), { origin: "cli" });

    const controller = new AbortController();
    const iter = log.readThenLive({ signal: controller.signal });

    const first = await iter.next();
    expect(first.done).toBe(false);

    controller.abort();
    const next = await iter.next();
    expect(next.done).toBe(true);
  });
});
