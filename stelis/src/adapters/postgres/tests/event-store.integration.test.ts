import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { Pool } from "pg";
import { EventStore } from "../event-store.js";
import { ConcurrencyError } from "../../../core/eventsourcing/errors/event-errors.js";
import type {
  NewEventRow,
  StoredEventRow,
} from "../../../core/eventsourcing/ports/event-log-store.js";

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

function drain(iter: AsyncGenerator<StoredEventRow>): Promise<StoredEventRow[]> {
  return (async () => {
    const rows: StoredEventRow[] = [];
    for await (const row of iter) {
      rows.push(row);
    }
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
      await upgraded.append({ events: [{ ...newRow("sent", 1), kind: "command" }] });

      const rows = await drain(upgraded.read());
      expect(rows.map((r) => [r.type, r.kind])).toEqual([
        ["old", "event"],
        ["sent", "command"],
      ]);
      expect((await drain(upgraded.read({ kinds: ["command"] }))).map((r) => r.type)).toEqual([
        "sent",
      ]);
    } finally {
      await pool.query(`drop schema if exists "${legacy}" cascade`);
    }
  });
});

test("correlation filters each page and composes with the other read filters", async () => {
  const row = (correlationId: string): NewEventRow => ({
    type: "selected",
    payload: {},
    metadata: { correlationId },
  });
  await store.append({ events: [row("chat'1")] });
  await store.append({
    streamId: "chat",
    events: [
      row("chat'1"),
      row("other"),
      row("chat'1"),
      { ...row("chat'1"), type: "other" },
      { ...row("chat'1"), kind: "command" },
      row("chat'1"),
    ],
  });
  const rows = await drain(
    store.read({
      correlationId: "chat'1",
      streamId: "chat",
      types: ["selected"],
      kinds: ["event"],
      fromPosition: 2,
      batchSize: 1,
    }),
  );
  expect(rows.map((row) => row.globalPosition)).toEqual([4, 7]);
  expect(await drain(store.read({ correlationId: "missing" }))).toEqual([]);
});

describe("kind", () => {
  test("defaults to event and is kept on both insert paths", async () => {
    await store.append({ events: [newRow("a", 0), { ...newRow("b", 1), kind: "command" }] });
    await store.append({
      streamId: "s",
      events: [newRow("c", 2), { ...newRow("d", 3), kind: "command" }],
    });

    const rows = await drain(store.read());
    expect(rows.map((r) => r.kind)).toEqual(["event", "command", "event", "command"]);
    expect((await drain(store.read({ kinds: ["command"] }))).map((r) => r.type)).toEqual([
      "b",
      "d",
    ]);
    expect(await drain(store.read({ kinds: [] }))).toEqual([]);
  });
});

describe("append", () => {
  test("assigns contiguous positions in argument order", async () => {
    const results = await store.append({
      events: [newRow("a", 0), newRow("b", 1), newRow("c", 2)],
    });
    const positions = results.map((r) => r.position);
    expect(positions).toHaveLength(3);
    expect(positions[1]).toBe(positions[0]! + 1);
    expect(positions[2]).toBe(positions[1]! + 1);

    const rows = await drain(store.read());
    expect(rows.map((r) => r.type)).toEqual(["a", "b", "c"]);
    expect(rows.map((r) => r.payload)).toEqual([{ n: 0 }, { n: 1 }, { n: 2 }]);
    expect(rows.map((r) => r.metadata)).toEqual([{ seq: 0 }, { seq: 1 }, { seq: 2 }]);
    expect(rows.every((r) => r.streamId === "$all")).toBe(true);
    expect(rows.map((r) => r.globalPosition)).toEqual(positions);
  });

  test("the default stream is unversioned", async () => {
    const results = await store.append({ events: [newRow("a", 0)] });
    expect(results[0]!.version).toBeNull();
    const rows = await drain(store.read());
    expect(rows[0]!.version).toBeNull();
  });

  test("empty batch is a no-op", async () => {
    expect(await store.append({ events: [] })).toEqual([]);
    expect(await drain(store.read())).toEqual([]);
  });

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

describe("stream versioning", () => {
  test("assigns 1-based versions per stream", async () => {
    const first = await store.append({
      streamId: "issue-1",
      expectedVersion: 0,
      events: [newRow("a", 0), newRow("b", 1)],
    });
    expect(first.map((r) => r.version)).toEqual([1, 2]);

    const second = await store.append({
      streamId: "issue-1",
      expectedVersion: 2,
      events: [newRow("c", 2)],
    });
    expect(second[0]!.version).toBe(3);

    const rows = await drain(store.read());
    expect(rows.map((r) => [r.streamId, r.version])).toEqual([
      ["issue-1", 1],
      ["issue-1", 2],
      ["issue-1", 3],
    ]);
  });

  test("versions are independent across streams", async () => {
    await store.append({
      streamId: "issue-1",
      expectedVersion: 0,
      events: [newRow("a", 0)],
    });
    const other = await store.append({
      streamId: "issue-2",
      expectedVersion: 0,
      events: [newRow("b", 1)],
    });
    expect(other[0]!.version).toBe(1);
  });

  test("a stale expected version is rejected", async () => {
    await store.append({
      streamId: "issue-1",
      expectedVersion: 0,
      events: [newRow("a", 0)],
    });
    await expect(
      store.append({
        streamId: "issue-1",
        expectedVersion: 0,
        events: [newRow("b", 1)],
      }),
    ).rejects.toBeInstanceOf(ConcurrencyError);
  });

  test("an ahead expected version is rejected", async () => {
    await expect(
      store.append({
        streamId: "issue-1",
        expectedVersion: 5,
        events: [newRow("a", 0)],
      }),
    ).rejects.toBeInstanceOf(ConcurrencyError);
  });

  test("the conflict reports expected and actual versions", async () => {
    await store.append({
      streamId: "issue-1",
      expectedVersion: 0,
      events: [newRow("a", 0)],
    });
    await store
      .append({
        streamId: "issue-1",
        expectedVersion: 0,
        events: [newRow("b", 1)],
      })
      .then(
        () => {
          throw new Error("expected a ConcurrencyError");
        },
        (err) => {
          expect(err).toBeInstanceOf(ConcurrencyError);
          expect(err.streamId).toBe("issue-1");
          expect(err.expectedVersion).toBe(0);
          expect(err.actualVersion).toBe(1);
        },
      );
  });

  test('"any" appends to a named stream keep assigning sequential versions', async () => {
    const a = await store.append({
      streamId: "issue-1",
      events: [newRow("a", 0)],
    });
    const b = await store.append({
      streamId: "issue-1",
      events: [newRow("b", 1)],
    });
    expect(a[0]!.version).toBe(1);
    expect(b[0]!.version).toBe(2);
  });

  test('a numeric expectedVersion targeting "$all" is rejected', async () => {
    await expect(
      store.append({ expectedVersion: 0, events: [newRow("a", 0)] }),
    ).rejects.toBeInstanceOf(TypeError);
    await expect(
      store.append({
        streamId: "$all",
        expectedVersion: 0,
        events: [newRow("b", 1)],
      }),
    ).rejects.toBeInstanceOf(TypeError);
    expect(await drain(store.read())).toEqual([]);
  });

  test('omitting expectedVersion on "$all" appends unversioned', async () => {
    const noStream = await store.append({ events: [newRow("a", 0)] });
    const named = await store.append({
      streamId: "$all",
      events: [newRow("b", 1)],
    });
    expect(noStream[0]!.version).toBeNull();
    expect(named[0]!.version).toBeNull();
    const rows = await drain(store.read());
    expect(rows.every((r) => r.version === null)).toBe(true);
  });

  test("only one of two racing versioned appends wins", async () => {
    const attempt = () =>
      store.append({
        streamId: "issue-1",
        expectedVersion: 0,
        events: [newRow("x", 0)],
      });
    const settled = await Promise.allSettled([attempt(), attempt()]);
    const fulfilled = settled.filter((s) => s.status === "fulfilled");
    const rejected = settled.filter((s) => s.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toBeInstanceOf(ConcurrencyError);

    const rows = await drain(store.read());
    expect(rows).toHaveLength(1);
  });
});

describe("read", () => {
  test("respects fromPosition", async () => {
    const results = await store.append({
      events: [newRow("a", 0), newRow("b", 1), newRow("c", 2)],
    });
    const rows = await drain(store.read({ fromPosition: results[0]!.position }));
    expect(rows.map((r) => r.type)).toEqual(["b", "c"]);
  });

  test("respects types filter", async () => {
    await store.append({
      events: [newRow("keep", 0), newRow("drop", 1), newRow("keep", 2), newRow("other", 3)],
    });
    const rows = await drain(store.read({ types: ["keep", "other"] }));
    expect(rows.map((r) => r.type)).toEqual(["keep", "keep", "other"]);
  });

  test("empty types filter matches nothing", async () => {
    await store.append({ events: [newRow("a", 0), newRow("b", 1)] });
    expect(await drain(store.read({ types: [] }))).toEqual([]);
  });

  test("combines fromPosition and types filters", async () => {
    const results = await store.append({
      events: [newRow("keep", 0), newRow("drop", 1), newRow("keep", 2), newRow("keep", 3)],
    });
    const rows = await drain(store.read({ fromPosition: results[0]!.position, types: ["keep"] }));
    expect(rows.map((r) => (r.payload as { n: number }).n)).toEqual([2, 3]);
  });

  test("targets one stream", async () => {
    await store.append({ streamId: "orders/team/a", events: [newRow("a", 1)] });
    await store.append({ streamId: "orders/team/b", events: [newRow("b", 2)] });
    await store.append({ streamId: "orders/other/a", events: [newRow("c", 3)] });

    expect((await drain(store.read({ streamId: "orders/team/a" }))).map((row) => row.type)).toEqual(
      ["a"],
    );
  });

  test("iterates across batch boundaries", async () => {
    const batchSize = 10;
    const total = 25;
    const small = new EventStore(pool, { schema, batchSize });
    const rows: NewEventRow[] = [];
    for (let n = 0; n < total; n++) {
      rows.push(newRow("e", n));
    }
    await small.append({ events: rows });

    const read = await drain(small.read());
    expect(read).toHaveLength(total);
    expect(read.map((r) => (r.payload as { n: number }).n)).toEqual(
      Array.from({ length: total }, (_, n) => n),
    );
    for (let i = 1; i < read.length; i++) {
      expect(read[i]!.globalPosition).toBeGreaterThan(read[i - 1]!.globalPosition);
    }
  });

  test("terminates when row count is an exact multiple of batchSize", async () => {
    const batchSize = 10;
    const total = 20;
    const exact = new EventStore(pool, { schema, batchSize });
    const rows: NewEventRow[] = [];
    for (let n = 0; n < total; n++) {
      rows.push(newRow("e", n));
    }
    await exact.append({ events: rows });

    const read = await drain(exact.read());
    expect(read).toHaveLength(total);
  });
});

describe("readLast", () => {
  test("selects one row by position, excluding other types and commands", async () => {
    await store.append({ events: [newRow("keep", 1), newRow("keep", 2)] });
    const [latest] = await store.append({ streamId: "another", events: [newRow("keep", 3)] });
    await store.append({ events: [newRow("other", 4), { ...newRow("keep", 5), kind: "command" }] });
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
      expect(query.mock.calls[0]![0]).toMatch(/order by global_position desc\s+limit 1/);
    } finally {
      query.mockRestore();
    }
  });

  test("returns undefined for an empty log, unmatched type, or command-only type", async () => {
    expect(await store.readLast("keep")).toBeUndefined();
    await store.append({ events: [{ ...newRow("keep", 1), kind: "command" }] });
    expect(await store.readLast("keep")).toBeUndefined();
    expect(await store.readLast("missing")).toBeUndefined();
    expect(await store.readLast("keep' or true --")).toBeUndefined();
  });
});

describe("following the store", () => {
  test("two stores appending at once on one database give a follower every position in order", async () => {
    const other = new EventStore(new Pool({ connectionString }), { schema });
    const seen: number[] = [];
    let delivered = 0;
    let pumping = Promise.resolve();
    const pump = () => {
      pumping = pumping.then(async () => {
        for await (const row of store.read({ fromPosition: delivered })) {
          delivered = row.globalPosition;
          seen.push(row.globalPosition);
        }
      });
    };
    const unwatch = store.watch(pump);
    try {
      await Promise.all(
        Array.from({ length: 40 }, (_, i) =>
          (i % 2 === 0 ? store : other).append({
            streamId: i % 3 === 0 ? `stream-${i}` : undefined,
            events: [newRow("Concurrent", i)],
          }),
        ),
      );
      const head = await store.head();
      await vi.waitFor(
        async () => {
          pump();
          await pumping;
          expect(delivered).toBe(head);
        },
        { timeout: 5_000 },
      );
      const all = (await drain(store.read())).map((row) => row.globalPosition);
      expect(seen).toEqual(all);
      expect(all).toHaveLength(40);
    } finally {
      unwatch();
      await other.close();
    }
  });

  test("watch wakes on an append from another store", async () => {
    const other = new EventStore(new Pool({ connectionString }), { schema });
    let wakes = 0;
    const unwatch = store.watch(() => wakes++);
    try {
      await vi.waitFor(() => expect(wakes).toBeGreaterThan(0));
      const before = wakes;
      await other.append({ events: [newRow("Woken", 1)] });
      await vi.waitFor(() => expect(wakes).toBeGreaterThan(before), { timeout: 1_500 });
    } finally {
      unwatch();
      await other.close();
    }
  });
});

describe("schema versions", () => {
  test("are kept on both insert paths, and a row without one counts as v1", async () => {
    await store.append({ events: [{ ...newRow("a", 1), schemaVersion: 2 }, newRow("a", 2)] });
    await store.append({
      streamId: "s",
      events: [{ ...newRow("b", 3), schemaVersion: 3 }],
    });
    await store.append({ events: [{ ...newRow("a", 4), kind: "command", schemaVersion: 7 }] });

    expect((await drain(store.read())).map((row) => row.schemaVersion)).toEqual([2, null, 3, 7]);
    expect(await store.countSchemaVersions()).toEqual([
      { type: "a", schemaVersion: 1, count: 1 },
      { type: "a", schemaVersion: 2, count: 1 },
      { type: "b", schemaVersion: 3, count: 1 },
    ]);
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
