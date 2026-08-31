import { afterAll, afterEach, beforeEach, describe, expect, test } from "vitest";
import { Pool } from "pg";
import { TaskLogStore } from "../task-log-store.js";

const connectionString =
  process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis";

const pool = new Pool({ connectionString });

// Each test runs against its own Postgres schema so tables never collide.
let schema: string;
let store: TaskLogStore;
let counter = 0;

beforeEach(async () => {
  schema = `test_tl_${process.pid}_${counter++}`;
  await pool.query(`drop schema if exists "${schema}" cascade`);
  store = new TaskLogStore(pool, { schema });
  await store.ensureSchema();
});

afterEach(async () => {
  await pool.query(`drop schema if exists "${schema}" cascade`);
});

afterAll(async () => {
  await pool.end();
});

describe("ensureSchema", () => {
  test("is idempotent", async () => {
    await expect(store.ensureSchema()).resolves.toBeUndefined();
    await expect(store.ensureSchema()).resolves.toBeUndefined();
  });

  test("refuses a schema name that would need quoting", () => {
    expect(() => new TaskLogStore(pool, { schema: 'x"; drop table events; --' })).toThrow(
      /Unsafe SQL identifier/,
    );
  });
});

describe("append", () => {
  test("reads back in write order across flushes", async () => {
    await store.append("t1", ["first", "second"]);
    await store.append("t1", ["third"]);
    expect(await store.read("t1")).toEqual(["first", "second", "third"]);
  });

  test("keeps tasks apart", async () => {
    await store.append("t1", ["mine"]);
    await store.append("t2", ["yours"]);
    expect(await store.read("t1")).toEqual(["mine"]);
    expect(await store.read("t2")).toEqual(["yours"]);
  });

  test("stores escape sequences as written", async () => {
    const chunk = "\x1b[2m$ claude -p 'do the thing'\x1b[0m\r\n";
    await store.append("t1", [chunk]);
    expect(await store.read("t1")).toEqual([chunk]);
  });

  test("stores a chunk carrying a NUL byte, without it", async () => {
    await store.append("t1", ["before\0after"]);
    expect(await store.read("t1")).toEqual(["beforeafter"]);
  });

  test("writes nothing for an empty batch", async () => {
    await store.append("t1", []);
    expect(await store.read("t1")).toEqual([]);
  });
});

describe("read", () => {
  test("is empty for a task no session ran for", async () => {
    expect(await store.read("never-worked")).toEqual([]);
  });
});

describe("index", () => {
  const ids = (summaries: { taskId: string }[]) => summaries.map((s) => s.taskId);

  test("lists one row per task, most recently written first", async () => {
    await store.append("t-1", ["one"]);
    await store.append("t-2", ["two"]);
    await store.append("t-1", ["one again"]);

    // t-1 wrote last, so it is first, and it is one row rather than two.
    expect(ids(await store.index())).toEqual(["t-1", "t-2"]);
  });

  test("sizes a log by the bytes stored", async () => {
    // Two bytes in UTF-8, so a length in characters would undercount it.
    await store.append("t-1", ["ab", "é"]);
    const [summary] = await store.index();
    expect(summary).toMatchObject({ taskId: "t-1", bytes: 4 });
    expect(summary!.lastAt).toBeInstanceOf(Date);
  });

  test("filters by task id substring, case-insensitively", async () => {
    await store.append("019FC754-abcd", ["one"]);
    await store.append("019fc999-ffff", ["two"]);

    expect(ids(await store.index("fc754"))).toEqual(["019FC754-abcd"]);
    expect(ids(await store.index("ABCD"))).toEqual(["019FC754-abcd"]);
    expect(ids(await store.index("019fc"))).toHaveLength(2);
    expect(await store.index("nothing-like-it")).toEqual([]);
  });

  // A task id can hold either character, and a filter is a substring, not a
  // pattern the reader is writing.
  test("treats % and _ in a filter as characters", async () => {
    await store.append("100%-done", ["one"]);
    await store.append("anything-at-all", ["two"]);

    expect(ids(await store.index("%-"))).toEqual(["100%-done"]);
    expect(ids(await store.index("_"))).toEqual([]);
  });

  test("is empty when nothing has been recorded", async () => {
    expect(await store.index()).toEqual([]);
  });
});
