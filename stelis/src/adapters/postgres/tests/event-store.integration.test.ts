import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";
import { Pool } from "pg";
import { EventStore } from "../event-store.js";
import {
  drain,
  eventLogStoreContract,
  newRow,
} from "../../../core/eventsourcing/tests/event-log-store-contract.js";

const connectionString =
  process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis";

const pool = new Pool({ connectionString });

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

describe("ensureSchema", () => {
  test("is idempotent", async () => {
    await expect(store.ensureSchema()).resolves.toBeUndefined();
    await expect(store.ensureSchema()).resolves.toBeUndefined();
  });

  test("adds the kind column to a table created without one", async () => {
    const legacy = `test_es_legacy_${process.pid}_${counter++}`;
    await pool.query(`drop schema if exists "${legacy}" cascade`);
    await pool.query(`create schema "${legacy}"`);
    await pool.query(`
      create table "${legacy}"."events" (
        global_position bigserial primary key,
        stream_id text not null default '$all',
        version bigint,
        type text not null,
        payload jsonb not null,
        metadata jsonb not null,
        created_at timestamptz not null default now(),
        unique (stream_id, version)
      )
    `);
    await pool.query(
      `insert into "${legacy}"."events" (type, payload, metadata) values ('old', '{}', '{}')`,
    );
    try {
      const upgraded = new EventStore(pool, { schema: legacy });
      await upgraded.ensureSchema();
      const indexes = await pool.query(
        "select indexdef from pg_indexes where schemaname = $1 and indexname = $2",
        [legacy, "events_correlation_position_idx"],
      );
      expect(indexes.rows).toEqual([
        {
          indexdef: expect.stringContaining(
            "((metadata ->> 'correlationId'::text)), global_position",
          ),
        },
      ]);
      await upgraded.append({
        events: [{ ...newRow("sent", 1), kind: "command" }],
      });

      const rows = await drain(upgraded.read());
      expect(rows.map((r) => [r.type, r.kind])).toEqual([
        ["old", "event"],
        ["sent", "command"],
      ]);
      expect(
        (await drain(upgraded.read({ kinds: ["command"] }))).map((r) => r.type),
      ).toEqual(["sent"]);
    } finally {
      await pool.query(`drop schema if exists "${legacy}" cascade`);
    }
  });
});

describe("the event log store contract", () => {
  eventLogStoreContract(
    (options) => new EventStore(pool, { schema, ...options }),
  );
});

describe("append", () => {
  test("a failing row rolls back the whole batch", async () => {
    await store.append({ events: [newRow("first", 0)] });

    const bad = [
      newRow("ok", 1),
      { type: null as unknown as string, payload: {}, metadata: {} },
      newRow("ok", 2),
    ];
    await expect(store.append({ events: bad })).rejects.toThrow();

    const rows = await drain(store.read());
    expect(rows.map((r) => r.type)).toEqual(["first"]);
  });
});

describe("readLast", () => {
  test("selects one row by position, excluding other types and commands", async () => {
    await store.append({ events: [newRow("keep", 1), newRow("keep", 2)] });
    const [latest] = await store.append({
      streamId: "another",
      events: [newRow("keep", 3)],
    });
    await store.append({
      events: [newRow("other", 4), { ...newRow("keep", 5), kind: "command" }],
    });
    await pool.query(
      `update "${schema}".events set created_at = '2000-01-01' where global_position = $1`,
      [latest!.position],
    );
    const query = vi.spyOn(pool, "query");
    try {
      const last = await store.readLast("keep");
      expect(last).toMatchObject({
        globalPosition: latest!.position,
        streamId: "another",
        version: 1,
        kind: "event",
        payload: { n: 3 },
      });
      expect(query).toHaveBeenCalledTimes(1);
      expect(query.mock.calls[0]![0]).toMatch(
        /order by global_position desc\s+limit 1/,
      );
    } finally {
      query.mockRestore();
    }
  });
});

describe("lock", () => {
  test("shared holders coexist and keep an exclusive one out until they release", async () => {
    const first = await store.lock("shared");
    const second = await store.lock("shared");
    expect(first).toBeDefined();
    expect(second).toBeDefined();
    expect(await store.lock("exclusive")).toBeUndefined();

    await first!();
    await second!();
    const exclusive = await store.lock("exclusive");
    expect(exclusive).toBeDefined();
    expect(await store.lock("shared")).toBeUndefined();
    await exclusive!();
  });
});
