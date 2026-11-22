import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
} from "vite-plus/test";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { EventStore } from "../../adapters/postgres/event-store.js";
import {
  killSpawned,
  runCli,
  startServer,
  stopCli,
  testDatabase,
  testLog,
  withAdmin,
  type TestLog,
} from "../../../test/helpers/cli.js";

const cwd = fileURLToPath(
  new URL("../../../test/fixtures/versioned-project", import.meta.url),
);

interface Row {
  global_position: number;
  id: string;
  payload: unknown;
  schema_version: number | null;
  created_at: string;
}

interface NewRow {
  kind?: string;
  type: string;
  payload: object;
  metadata: object;
  schemaVersion: number | null;
}

interface Log {
  db: string;
  inUse: string;
  open(): Promise<void>;
  close(): Promise<void>;
  dispose(): Promise<void>;
  insert(row: NewRow): Promise<void>;
  rows(table?: string): Promise<Row[]>;
  archives(): Promise<string[]>;
  appendUnknown(): Promise<number>;
}

function sqliteLog(): Log {
  let sqlite: TestLog;
  return {
    get db() {
      return sqlite.file;
    },
    get inUse() {
      return `\`stelis start\` has ${sqlite.file} open. Stop it, then migrate.`;
    },
    open: async () => {
      sqlite = testLog();
      sqlite.events();
    },
    close: async () => sqlite.remove(),
    dispose: async () => {},
    insert: async ({
      kind = "event",
      type,
      payload,
      metadata,
      schemaVersion,
    }) => {
      sqlite.query(
        `insert into events (kind, type, payload, metadata, schema_version) values (?, ?, ?, ?, ?)`,
        [
          kind,
          type,
          JSON.stringify(payload),
          JSON.stringify(metadata),
          schemaVersion,
        ],
      );
    },
    rows: async (table = "events") =>
      sqlite
        .query<Row & { payload: string }>(
          `select global_position, metadata ->> 'id' as id, payload, schema_version, created_at
           from "${table}" order by global_position`,
        )
        .map((row) => ({ ...row, payload: JSON.parse(row.payload) })),
    archives: async () =>
      sqlite
        .query<{ name: string }>(
          `select name from sqlite_master where type = 'table' and name like 'events\\_%' escape '\\'`,
        )
        .map((row) => row.name),
    appendUnknown: async () => {
      const [appended] = await sqlite.events().append({
        events: [{ type: "Unknown", payload: {}, metadata: {} }],
      });
      return appended!.position;
    },
  };
}

function postgresLog(): Log {
  const { name: testDb, url: testUrl } = testDatabase("migrate_test");
  let pool!: Pool;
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
  return {
    db: testUrl,
    inUse: "`stelis start` is running against this database.",
    open: async () => {
      if (pool === undefined) {
        await withAdmin(`drop database if exists "${testDb}"`);
        await withAdmin(`create database "${testDb}"`);
        pool = new Pool({ connectionString: testUrl });
      }
      await dropTables();
      await new EventStore(pool).ensureSchema();
    },
    close: async () => {
      await dropTables();
    },
    insert: async ({
      kind = "event",
      type,
      payload,
      metadata,
      schemaVersion,
    }) => {
      await pool.query(
        `insert into events (kind, type, payload, metadata, schema_version) values ($1, $2, $3, $4, $5)`,
        [kind, type, payload, metadata, schemaVersion],
      );
    },
    rows: async (table = "events") =>
      (
        await pool.query<
          Omit<Row, "global_position" | "created_at"> & {
            global_position: string;
            created_at: Date;
          }
        >(
          `select global_position, metadata ->> 'id' as id, payload, schema_version, created_at
           from "public"."${table}" order by global_position`,
        )
      ).rows.map((row) => ({
        ...row,
        global_position: Number(row.global_position),
        created_at: row.created_at.toISOString(),
      })),
    archives: async () =>
      (
        await pool.query<{ table_name: string }>(
          `select table_name from information_schema.tables
           where table_schema = 'public' and table_name like 'events\\_%'`,
        )
      ).rows.map((row) => row.table_name),
    appendUnknown: async () => {
      const [appended] = await new EventStore(pool).append({
        events: [{ type: "Unknown", payload: {}, metadata: {} }],
      });
      return appended!.position;
    },
    dispose: async () => {
      await pool?.end();
      await withAdmin(`drop database if exists "${testDb}" with (force)`);
    },
  };
}

const logs: [string, () => Log][] = [
  ["SQLite", sqliteLog],
  ["Postgres", postgresLog],
];

describe.each(logs)("on %s", (_, make) => {
  const log = make();

  const env = (upcasters: "present" | "missing" | "broken") => ({
    STELIS_DB: log.db,
    STELIS_PORT: "0",
    UPCASTERS: upcasters,
  });

  const stelis = (
    args: string[],
    upcasters: "present" | "missing" | "broken" = "present",
  ) => runCli(args, { cwd, env: env(upcasters) });

  let ids = 0;

  const insert = async (
    payload: object,
    schemaVersion: number | null,
  ): Promise<void> => {
    const id = `event-${++ids}`;
    await log.insert({
      type: "VisualisationRequested",
      payload,
      metadata: {
        id,
        origin: "test",
        correlationId: id,
        timestamp: new Date(0).toISOString(),
      },
      schemaVersion,
    });
  };

  const seedOldLog = async (): Promise<void> => {
    await insert({ orderId: "317a", size: 4 }, null);
    await insert({ orderId: "9b2c", size: 6 }, 1);
    await insert({ enquiryId: "c41d", size: 8 }, 2);
  };

  beforeEach(async () => {
    await log.open();
  });

  afterEach(async () => {
    killSpawned();
    await log.close();
  });

  afterAll(async () => {
    await log.dispose();
  });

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
        const { events } = (await response.json()) as {
          events: { payload: unknown }[];
        };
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
      await log.insert({
        kind: "command",
        type: "Unknown",
        payload: {},
        metadata: {
          id: "command-1",
          origin: "test",
          correlationId: "command-1",
          timestamp: "1970-01-01",
        },
        schemaVersion: null,
      });
      const before = await log.rows();

      const result = await stelis(["migrate"]);
      expect(result.code, result.output).toBe(0);
      const [archive] = await log.archives();
      expect(archive).toMatch(/^events_\d{8}_\d{4}$/);
      expect(result.output).toBe(
        [
          "VisualisationRequested  v1 → v2   2 events",
          "2 events already current",
          `Copied 4 events. The previous log is kept as ${archive}.`,
          "",
        ].join("\n"),
      );

      const after = await log.rows();
      expect(
        after.map(({ global_position, id, created_at }) => ({
          global_position,
          id,
          created_at,
        })),
      ).toEqual(
        before.map(({ global_position, id, created_at }) => ({
          global_position,
          id,
          created_at,
        })),
      );
      expect(after.map((row) => [row.payload, row.schema_version])).toEqual([
        [{ enquiryId: "317a", size: 4 }, 2],
        [{ enquiryId: "9b2c", size: 6 }, 2],
        [{ enquiryId: "c41d", size: 8 }, 2],
        [{}, null],
      ]);
      expect(await log.rows(archive)).toEqual(before);

      expect(await log.appendUnknown()).toBe(
        before.at(-1)!.global_position + 1,
      );

      const cli = await startServer(env("missing"), cwd);
      expect(await stopCli(cli)).toBe(0);
    });

    test("--dry-run prints the counts and writes nothing", async () => {
      await seedOldLog();
      const before = await log.rows();
      const result = await stelis(["migrate", "--dry-run"]);
      expect(result.code, result.output).toBe(0);
      expect(result.output).toContain(
        "VisualisationRequested  v1 → v2   2 events",
      );
      expect(result.output).toContain("Dry run: nothing was written.");
      expect(await log.rows()).toEqual(before);
      expect(await log.archives()).toEqual([]);
    });

    test("an event that fails to upcast is listed and nothing changes", async () => {
      await seedOldLog();
      const before = await log.rows();
      const result = await stelis(["migrate"], "broken");
      expect(result.code).not.toBe(0);
      expect(result.output).toContain(
        "2 events cannot be migrated, so the log is unchanged:",
      );
      expect(result.output).toMatch(
        /position 1: "VisualisationRequested" v1 upcast to v2 fails/,
      );
      expect(result.output).toMatch(
        /position 2: "VisualisationRequested" v1 upcast to v2 fails/,
      );
      expect(await log.rows()).toEqual(before);
      expect(await log.archives()).toEqual([]);
    });

    test("refuses to run while stelis start has the log open", async () => {
      await seedOldLog();
      const cli = await startServer(env("present"), cwd);
      try {
        const before = await log.rows();
        const result = await stelis(["migrate"]);
        expect(result.code).not.toBe(0);
        expect(result.output).toContain(log.inUse);
        expect(await log.rows()).toEqual(before);
      } finally {
        await stopCli(cli);
      }
    });
  });
});
