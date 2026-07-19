import { afterAll, afterEach, beforeEach, describe, expect, test } from "vitest";
import { Pool } from "pg";
import { EventStore, type NewEventRow, type StoredEventRow } from "../../src/event-store.js";

const connectionString =
  process.env.DATABASE_URL ?? "postgres://orchid:orchid@localhost:5432/orchid";

const pool = new Pool({ connectionString });

// Each test runs against its own Postgres schema so tables never collide.
let schema: string;
let store: EventStore;
let counter = 0;

beforeEach(async () => {
  schema = `test_es_${process.pid}_${counter++}`;
  await pool.query(`drop schema if exists "${schema}" cascade`);
  store = new EventStore(pool, { schema });
  await store.ensureSchema();
});

afterEach(async () => {
  await pool.query(`drop schema if exists "${schema}" cascade`);
});

afterAll(async () => {
  await pool.end();
});

function drain(iter: AsyncGenerator<StoredEventRow>): Promise<StoredEventRow[]> {
  return (async () => {
    const rows: StoredEventRow[] = [];
    for await (const row of iter) rows.push(row);
    return rows;
  })();
}

function newRow(type: string, n: number): NewEventRow {
  return { type, payload: { n }, metadata: { seq: n } };
}

describe("ensureSchema", () => {
  test("is idempotent", async () => {
    await expect(store.ensureSchema()).resolves.toBeUndefined();
    await expect(store.ensureSchema()).resolves.toBeUndefined();
  });
});

describe("append", () => {
  test("assigns contiguous positions in argument order", async () => {
    const positions = await store.append([
      newRow("a", 0),
      newRow("b", 1),
      newRow("c", 2),
    ]);
    expect(positions).toHaveLength(3);
    expect(positions[1]).toBe(positions[0]! + 1);
    expect(positions[2]).toBe(positions[1]! + 1);

    const rows = await drain(store.read());
    expect(rows.map((r) => r.type)).toEqual(["a", "b", "c"]);
    expect(rows.map((r) => r.payload)).toEqual([{ n: 0 }, { n: 1 }, { n: 2 }]);
    expect(rows.map((r) => r.metadata)).toEqual([
      { seq: 0 },
      { seq: 1 },
      { seq: 2 },
    ]);
    expect(rows.every((r) => r.streamId === "$all")).toBe(true);
    // Returned positions match the positions read back for the same rows.
    expect(rows.map((r) => r.globalPosition)).toEqual(positions);
  });

  test("empty batch is a no-op", async () => {
    expect(await store.append([])).toEqual([]);
    expect(await drain(store.read())).toEqual([]);
  });

  test("a failing row rolls back the whole batch", async () => {
    await store.append([newRow("first", 0)]);

    // Force a constraint violation mid-batch: NOT NULL on type.
    const bad = [
      newRow("ok", 1),
      { type: null as unknown as string, payload: {}, metadata: {} },
      newRow("ok", 2),
    ];
    await expect(store.append(bad)).rejects.toThrow();

    const rows = await drain(store.read());
    expect(rows.map((r) => r.type)).toEqual(["first"]);
  });
});

describe("read", () => {
  test("respects fromPosition", async () => {
    const positions = await store.append([
      newRow("a", 0),
      newRow("b", 1),
      newRow("c", 2),
    ]);
    const rows = await drain(store.read({ fromPosition: positions[0] }));
    expect(rows.map((r) => r.type)).toEqual(["b", "c"]);
  });

  test("respects types filter", async () => {
    await store.append([
      newRow("keep", 0),
      newRow("drop", 1),
      newRow("keep", 2),
      newRow("other", 3),
    ]);
    const rows = await drain(store.read({ types: ["keep", "other"] }));
    expect(rows.map((r) => r.type)).toEqual(["keep", "keep", "other"]);
  });

  test("empty types filter matches nothing", async () => {
    await store.append([newRow("a", 0), newRow("b", 1)]);
    expect(await drain(store.read({ types: [] }))).toEqual([]);
  });

  test("combines fromPosition and types filters", async () => {
    const positions = await store.append([
      newRow("keep", 0),
      newRow("drop", 1),
      newRow("keep", 2),
      newRow("keep", 3),
    ]);
    const rows = await drain(
      store.read({ fromPosition: positions[0], types: ["keep"] }),
    );
    expect(rows.map((r) => (r.payload as { n: number }).n)).toEqual([2, 3]);
  });

  test("iterates across batch boundaries", async () => {
    const batchSize = 10;
    const total = 25;
    const small = new EventStore(pool, { schema, batchSize });
    const rows: NewEventRow[] = [];
    for (let n = 0; n < total; n++) rows.push(newRow("e", n));
    await small.append(rows);

    const read = await drain(small.read());
    expect(read).toHaveLength(total);
    expect(read.map((r) => (r.payload as { n: number }).n)).toEqual(
      Array.from({ length: total }, (_, n) => n),
    );
    // Positions strictly increasing.
    for (let i = 1; i < read.length; i++) {
      expect(read[i]!.globalPosition).toBeGreaterThan(read[i - 1]!.globalPosition);
    }
  });

  test("terminates when row count is an exact multiple of batchSize", async () => {
    const batchSize = 10;
    const total = 20;
    const exact = new EventStore(pool, { schema, batchSize });
    const rows: NewEventRow[] = [];
    for (let n = 0; n < total; n++) rows.push(newRow("e", n));
    await exact.append(rows);

    const read = await drain(exact.read());
    expect(read).toHaveLength(total);
  });
});
