import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
import {
  drain,
  eventLogStoreContract,
  newRow,
} from "../../../core/eventsourcing/tests/event-log-store-contract.js";
import { runLogStoreContract } from "../../../core/runs/tests/run-log-store-contract.js";
import { routerStateContract } from "../../../core/runs/tests/router-state-contract.js";
import type { SqliteDriver } from "../driver.js";
import { SqliteEventStore } from "../event-store.js";
import { lockLogFile, openLogFile } from "../log-file.js";
import { SqliteRunLogStore } from "../run-log-store.js";
import { BucketRunLogs } from "../bucket-run-logs.js";
import { MemoryBucket } from "../../../core/runs/services/memory-bucket.js";
import { SqliteRouterState } from "../router-state.js";
import { SqliteTimers } from "../timers.js";

let dir: string;
let file: string;
let opened: SqliteDriver[];

function open(): SqliteDriver {
  const driver = openLogFile(file);
  opened.push(driver);
  return driver;
}

function openStore(options: { batchSize?: number } = {}): SqliteEventStore {
  const store = new SqliteEventStore(open(), options);
  store.ensureSchema();
  return store;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "stelis-sqlite-"));
  file = join(dir, "log.db");
  opened = [];
});

afterEach(() => {
  for (const driver of opened) {
    driver.close();
  }
  rmSync(dir, { recursive: true, force: true });
});

describe("the event log store contract", () => {
  eventLogStoreContract(openStore);
});

describe("the run log store contract", () => {
  runLogStoreContract(() => {
    const store = new SqliteRunLogStore(open());
    store.ensureSchema();
    return store;
  });
});

describe("the run log store contract, with segments in bucket", () => {
  runLogStoreContract(() => {
    const store = new BucketRunLogs(open(), new MemoryBucket(), {
      segmentChars: 8,
    });
    store.ensureSchema();
    return store;
  });
});

describe("BucketRunLogs", () => {
  test("moves a run's output into a blob once it grows, keeping a row per chunk", async () => {
    const bucket = new MemoryBucket();
    const driver = open();
    const store = new BucketRunLogs(driver, bucket, { segmentChars: 10 });
    store.ensureSchema();

    await store.append("r1", ["hello ", "world"]);
    await store.append("r1", ["!"]);
    await store.append("r2", ["other"]);

    expect(bucket.keys()).toEqual(["run-logs/r1/1"]);
    expect(
      driver.query(
        "select chunk, segment, idx from run_log_chunks order by id",
      ),
    ).toEqual([
      { chunk: null, segment: "run-logs/r1/1", idx: 0 },
      { chunk: null, segment: "run-logs/r1/1", idx: 1 },
      { chunk: "!", segment: null, idx: null },
      { chunk: "other", segment: null, idx: null },
    ]);
    expect(await store.read("r1")).toEqual(["hello ", "world", "!"]);
    expect(
      (await store.entries({ after: "0" })).entries.map((entry) => entry.chunk),
    ).toEqual(["hello ", "world", "!", "other"]);
  });

  test("moves a run's output out once it is older than the kept tail", async () => {
    const bucket = new MemoryBucket();
    const store = new BucketRunLogs(open(), bucket, { tailKeptMs: 0 });
    store.ensureSchema();

    await store.append("r1", ["a"]);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await store.append("r2", ["b"]);

    expect(bucket.keys()).toContain("run-logs/r1/1");
    expect(await store.read("r1")).toEqual(["a"]);
  });
});

describe("the router state contract", () => {
  routerStateContract(() => {
    const state = new SqliteRouterState(open());
    state.ensureSchema();
    return state;
  });
});

describe("SqliteTimers", () => {
  function openTimers(alarms: (number | undefined)[]): SqliteTimers {
    const timers = new SqliteTimers(open(), (at) => alarms.push(at));
    timers.ensureSchema();
    return timers;
  }

  test("sets the alarm to the earliest time and fires every key that is due", () => {
    const alarms: (number | undefined)[] = [];
    const timers = openTimers(alarms);
    const fired: string[] = [];
    timers.onFire((key) => fired.push(key));

    timers.set("a", new Date(2_000));
    timers.set("b", new Date(1_000));
    timers.set("c", new Date(5_000));
    expect(alarms.at(-1)).toBe(1_000);
    expect(timers.at("a")).toEqual(new Date(2_000));

    timers.fireDue(2_000);
    expect(fired.sort()).toEqual(["a", "b"]);
    expect(timers.at("a")).toBeUndefined();
    expect(alarms.at(-1)).toBe(5_000);

    timers.clear("c");
    expect(alarms.at(-1)).toBeUndefined();
  });

  test("setting a key again replaces its time, and keys outlive the driver", () => {
    const timers = openTimers([]);
    timers.set("a", new Date(2_000));
    timers.set("a", new Date(3_000));

    expect(openTimers([]).at("a")).toEqual(new Date(3_000));
  });
});

test("routers with different keys keep their states apart", async () => {
  const a = new SqliteRouterState(open(), "a");
  a.ensureSchema();
  const b = new SqliteRouterState(open(), "b");
  const state = {
    position: 0,
    waitsForClaim: [],
    commands: [],
    instances: [],
    cronTicks: {},
  };
  await a.save(state);
  expect(await a.load()).toEqual(state);
  expect(await b.load()).toBeUndefined();
});

test("the file is in WAL mode and ensureSchema is idempotent", () => {
  const store = openStore();
  store.ensureSchema();
  expect(open().query("pragma journal_mode")).toEqual([
    { journal_mode: "wal" },
  ]);
});

test("a failing row rolls back the whole batch", async () => {
  const store = openStore();
  await store.append({ events: [newRow("first", 0)] });
  const bad = [
    newRow("ok", 1),
    { type: null as unknown as string, payload: {}, metadata: {} },
    newRow("ok", 2),
  ];
  await expect(store.append({ streamId: "s", events: bad })).rejects.toThrow();
  expect((await drain(store.read())).map((row) => row.type)).toEqual(["first"]);
});

test("a correlation read uses the correlation index", () => {
  openStore();
  const plan = open().query<{ detail: string }>(
    `explain query plan select * from events
     where global_position > 0 and json_extract(metadata, '$.correlationId') = 'c'
     order by global_position`,
  );
  expect(plan.map((step) => step.detail).join("\n")).toContain(
    "events_correlation_position_idx",
  );
});

describe("lockLogFile", () => {
  test("lets one holder in at a time", () => {
    const release = lockLogFile(file);
    expect(release).toBeDefined();
    expect(lockLogFile(file)).toBeUndefined();
    release!();
    const next = lockLogFile(file);
    expect(next).toBeDefined();
    next!();
  });
});

describe("seedIfEmpty", () => {
  test("seeds an empty log in one transaction and skips one with rows", async () => {
    const store = openStore();
    await store.seedIfEmpty(async (seeding) => {
      await seeding.append({ events: [newRow("a", 1)] });
      await seeding.append({
        streamId: "s",
        expectedVersion: 0,
        events: [newRow("b", 2)],
      });
    });
    await store.seedIfEmpty(async (seeding) => {
      await seeding.append({ events: [newRow("again", 3)] });
    });
    expect((await drain(store.read())).map((row) => row.type)).toEqual([
      "a",
      "b",
    ]);
  });

  test("a failing seed leaves the log empty", async () => {
    const store = openStore();
    await expect(
      store.seedIfEmpty(async (seeding) => {
        await seeding.append({ events: [newRow("a", 1)] });
        throw new Error("bad seed");
      }),
    ).rejects.toThrow("bad seed");
    expect(await drain(store.read())).toEqual([]);
  });

  test("concurrent seeds write once", async () => {
    const store = openStore();
    const seed = () =>
      store.seedIfEmpty(async (seeding) => {
        await seeding.append({ events: [newRow("a", 1)] });
      });
    await Promise.all([seed(), seed()]);
    expect(await drain(store.read())).toHaveLength(1);
  });
});

describe("rewrite", () => {
  test("copies rows through the transform, archives the old table and keeps counting", async () => {
    const store = openStore();
    await store.append({ events: [newRow("a", 1)] });
    await store.append({
      streamId: "s",
      events: [newRow("b", 2), newRow("c", 3)],
    });

    const { archive, copied } = store.rewrite(
      (row) => ({ ...row, payload: { moved: true }, schemaVersion: 2 }),
      "20261121_1200",
    );

    expect([archive, copied]).toEqual(["events_20261121_1200", 3]);
    const rows = await drain(store.read());
    expect(
      rows.map((row) => [
        row.globalPosition,
        row.streamId,
        row.version,
        row.payload,
      ]),
    ).toEqual([
      [1, "$all", null, { moved: true }],
      [2, "s", 1, { moved: true }],
      [3, "s", 2, { moved: true }],
    ]);
    expect(await store.countSchemaVersions()).toEqual([
      { type: "a", schemaVersion: 2, count: 1 },
      { type: "b", schemaVersion: 2, count: 1 },
      { type: "c", schemaVersion: 2, count: 1 },
    ]);
    const archived = open().query<{ type: string }>(
      `select type from "${archive}"`,
    );
    expect(archived.map((row) => row.type)).toEqual(["a", "b", "c"]);

    const [next] = await store.append({
      streamId: "s",
      expectedVersion: 2,
      events: [newRow("d", 4)],
    });
    expect(next).toEqual({ position: 4, version: 3 });
    expect(store.rewrite((row) => row, "20261121_1200").archive).toBe(
      "events_20261121_1200_2",
    );
  });
});

describe("importRows", () => {
  const copied = (globalPosition: number, id = `id-${globalPosition}`) => ({
    globalPosition,
    streamId: "$all",
    version: null,
    kind: "event" as const,
    type: "copied",
    payload: {},
    metadata: { id },
    createdAt: new Date("2026-01-02T03:04:05.000Z"),
    schemaVersion: null,
  });

  test("writes rows at their positions and skips the ones it already holds", async () => {
    const store = openStore();

    expect(store.importRows([copied(1), copied(3)])).toHaveLength(2);
    expect(store.importRows([copied(1), copied(3), copied(4)])).toEqual([
      copied(4),
    ]);
    expect(
      (await drain(store.read())).map((row) => row.globalPosition),
    ).toEqual([1, 3, 4]);
  });

  test("refuses a position that holds another entry, or that comes before the head", async () => {
    const store = openStore();
    await store.append({ events: [newRow("live", 1)] });
    store.importRows([copied(3)]);

    expect(() => store.importRows([copied(1)])).toThrow(
      "Position 1 already holds another entry.",
    );
    expect(() => store.importRows([copied(2)])).toThrow(
      "The copied row at position 2 comes before the log's head at 3.",
    );
    expect(
      (await drain(store.read())).map((row) => row.globalPosition),
    ).toEqual([1, 3]);
  });
});
