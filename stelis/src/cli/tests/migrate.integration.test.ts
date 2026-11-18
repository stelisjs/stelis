import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { EventStore } from "../../adapters/postgres/event-store.js";
import {
  killSpawned,
  runCli,
  startServer,
  stopCli,
  testDatabase,
  withAdmin,
} from "../../../test/helpers/cli.js";

const { name: testDb, url: testUrl } = testDatabase("migrate_test");
const cwd = fileURLToPath(new URL("../../../test/fixtures/versioned-project", import.meta.url));

let pool!: Pool;

const env = (upcasters: "present" | "missing" | "broken") => ({
  DATABASE_URL: testUrl,
  STELIS_PORT: "0",
  UPCASTERS: upcasters,
});

const stelis = (args: string[], upcasters: "present" | "missing" | "broken" = "present") =>
  runCli(args, { cwd, env: env(upcasters) });

const dropTables = async () => {
  const { rows } = await pool.query<{ table_name: string }>(
    `select table_name from information_schema.tables
     where table_schema = 'public' and table_name like 'events%'`,
  );
  for (const { table_name } of rows) {
    await pool.query(`drop table "public"."${table_name}"`);
  }
  await pool.query(`drop table if exists "public"."run_logs"`);
};

beforeAll(async () => {
  await withAdmin(`drop database if exists "${testDb}"`);
  await withAdmin(`create database "${testDb}"`);
  pool = new Pool({ connectionString: testUrl });
});

beforeEach(async () => {
  await dropTables();
  await new EventStore(pool).ensureSchema();
});

afterEach(async () => {
  killSpawned();
  await dropTables();
});

afterAll(async () => {
  await pool.end();
  await withAdmin(`drop database if exists "${testDb}" with (force)`);
});

let ids = 0;

async function insert(payload: object, schemaVersion: number | null): Promise<void> {
  const id = `event-${++ids}`;
  await pool.query(
    `insert into events (type, payload, metadata, schema_version) values ($1, $2, $3, $4)`,
    [
      "VisualisationRequested",
      payload,
      { id, origin: "test", correlationId: id, timestamp: new Date(0).toISOString() },
      schemaVersion,
    ],
  );
}

async function seedOldLog(): Promise<void> {
  await insert({ orderId: "317a", size: 4 }, null);
  await insert({ orderId: "9b2c", size: 6 }, 1);
  await insert({ enquiryId: "c41d", size: 8 }, 2);
}

interface Row {
  global_position: string;
  id: string;
  payload: unknown;
  schema_version: number | null;
  created_at: Date;
}

const rows = async (table = "events"): Promise<Row[]> =>
  (
    await pool.query<Row>(
      `select global_position, metadata ->> 'id' as id, payload, schema_version, created_at
       from "public"."${table}" order by global_position`,
    )
  ).rows;

const archives = async (): Promise<string[]> =>
  (
    await pool.query<{ table_name: string }>(
      `select table_name from information_schema.tables
       where table_schema = 'public' and table_name like 'events\\_%'`,
    )
  ).rows.map((row) => row.table_name);

describe("integration: the startup check", () => {
  test("refuses a log holding a version with no upcaster", async () => {
    await seedOldLog();
    const result = await stelis(["start"], "missing");
    expect(result.code).not.toBe(0);
    expect(result.output).toContain(
      [
        "The event log has events this build cannot read:",
        "  VisualisationRequested v1 (2 events): no upcaster from v1 to v2",
        "Add the upcasters, or run `stelis migrate` with a build that still has them.",
      ].join("\n"),
    );
  });

  test("refuses a log holding a version above the current one", async () => {
    await insert({ enquiryId: "317a", size: 4 }, 3);
    const result = await stelis(["start"]);
    expect(result.code).not.toBe(0);
    expect(result.output).toContain(
      "VisualisationRequested v3 (1 event): newer than v2, the version this build defines",
    );
  });

  test("boots when upcasters cover the log, and serves the events at the current version", async () => {
    await seedOldLog();
    const cli = await startServer(env("present"), cwd);
    try {
      const response = await fetch(
        `http://localhost:${cli.port}/api/events?types=VisualisationRequested`,
      );
      const { events } = (await response.json()) as { events: { payload: unknown }[] };
      expect(events.map((event) => event.payload)).toEqual([
        { enquiryId: "317a", size: 4 },
        { enquiryId: "9b2c", size: 6 },
        { enquiryId: "c41d", size: 8 },
      ]);
    } finally {
      await stopCli(cli);
    }
  });
});

describe("integration: stelis migrate", () => {
  test("rewrites the log at the current version and keeps the previous one", async () => {
    await seedOldLog();
    await pool.query(
      `insert into events (kind, type, payload, metadata) values ('command', 'Unknown', '{}', $1)`,
      [{ id: "command-1", origin: "test", correlationId: "command-1", timestamp: "1970-01-01" }],
    );
    const before = await rows();

    const result = await stelis(["migrate"]);
    expect(result.code, result.output).toBe(0);
    const [archive] = await archives();
    expect(archive).toMatch(/^events_\d{8}_\d{4}$/);
    expect(result.output).toBe(
      [
        "VisualisationRequested  v1 → v2   2 events",
        "2 events already current",
        `Copied 4 events. The previous log is kept as ${archive}.`,
        "",
      ].join("\n"),
    );

    const after = await rows();
    expect(
      after.map(({ global_position, id, created_at }) => ({ global_position, id, created_at })),
    ).toEqual(
      before.map(({ global_position, id, created_at }) => ({ global_position, id, created_at })),
    );
    expect(after.map((row) => [row.payload, row.schema_version])).toEqual([
      [{ enquiryId: "317a", size: 4 }, 2],
      [{ enquiryId: "9b2c", size: 6 }, 2],
      [{ enquiryId: "c41d", size: 8 }, 2],
      [{}, null],
    ]);
    expect(await rows(archive)).toEqual(before);

    const store = new EventStore(pool);
    const [appended] = await store.append({
      events: [{ type: "Unknown", payload: {}, metadata: {} }],
    });
    expect(appended!.position).toBe(Number(before.at(-1)!.global_position) + 1);

    const cli = await startServer(env("missing"), cwd);
    expect(await stopCli(cli)).toBe(0);
  });

  test("--dry-run prints the counts and writes nothing", async () => {
    await seedOldLog();
    const before = await rows();
    const result = await stelis(["migrate", "--dry-run"]);
    expect(result.code, result.output).toBe(0);
    expect(result.output).toContain("VisualisationRequested  v1 → v2   2 events");
    expect(result.output).toContain("Dry run: nothing was written.");
    expect(await rows()).toEqual(before);
    expect(await archives()).toEqual([]);
  });

  test("an event that fails to upcast is listed and nothing changes", async () => {
    await seedOldLog();
    const before = await rows();
    const result = await stelis(["migrate"], "broken");
    expect(result.code).not.toBe(0);
    expect(result.output).toContain("2 events cannot be migrated, so the log is unchanged:");
    expect(result.output).toMatch(/position 1: "VisualisationRequested" v1 upcast to v2 fails/);
    expect(result.output).toMatch(/position 2: "VisualisationRequested" v1 upcast to v2 fails/);
    expect(await rows()).toEqual(before);
    expect(await archives()).toEqual([]);
  });

  test("refuses to run while stelis start runs against the same database", async () => {
    await seedOldLog();
    const cli = await startServer(env("present"), cwd);
    try {
      const before = await rows();
      const result = await stelis(["migrate"]);
      expect(result.code).not.toBe(0);
      expect(result.output).toContain("`stelis start` is running against this database.");
      expect(await rows()).toEqual(before);
    } finally {
      await stopCli(cli);
    }
  });
});
