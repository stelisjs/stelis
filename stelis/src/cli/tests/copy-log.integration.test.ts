import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "vite-plus/test";
import { Pool } from "pg";
import { EventStore } from "../../adapters/postgres/event-store.js";
import { RunLogStore } from "../../adapters/postgres/run-log-store.js";
import { lockLogFile } from "../../adapters/sqlite/log-file.js";
import type {
  EventLogStore,
  StoredEventRow,
} from "../../core/eventsourcing/ports/event-log-store.js";
import type {
  RunLogEntry,
  RunLogReads,
} from "../../core/runs/ports/run-log.js";
import {
  runCli,
  testDatabase,
  testLog,
  withAdmin,
  type TestLog,
} from "../../../test/helpers/cli.js";

const source = testDatabase("copy_log_source");
const target = testDatabase("copy_log_target");

let sourcePool: Pool;
let targetPool: Pool;
let file: TestLog;

const copy = (from: string, to: string) =>
  runCli(["copy-log", "--from", from, "--to", to]);

async function entries(store: EventLogStore): Promise<StoredEventRow[]> {
  return await Array.fromAsync(store.read());
}

async function runLogs(store: Required<RunLogReads>): Promise<RunLogEntry[]> {
  const all: RunLogEntry[] = [];
  let after = "0";
  while (true) {
    const page = await store.entries({ after });
    all.push(...page.entries);
    if (!page.hasMore) {
      return all;
    }
    after = page.entries.at(-1)!.id;
  }
}

async function seed(): Promise<void> {
  const store = new EventStore(sourcePool);
  await store.ensureSchema();
  const logs = new RunLogStore(sourcePool);
  await logs.ensureSchema();

  await store.append({
    events: Array.from({ length: 700 }, (_, n) => ({
      type: "IssueCreated",
      payload: { issueNum: n, title: `Issue ${n}` },
      metadata: {
        id: `event-${n}`,
        origin: "test",
        correlationId: `event-${n}`,
      },
      schemaVersion: n % 2 === 0 ? 2 : undefined,
    })),
  });
  await sourcePool.query(
    `select nextval(pg_get_serial_sequence('events', 'global_position'))`,
  );
  for (const issue of ["issue-1", "issue-2"]) {
    await store.append({
      streamId: issue,
      events: Array.from({ length: 250 }, (_, n) => ({
        type: "IssueWritten",
        payload: { body: `${issue} draft ${n}` },
        metadata: { id: `${issue}-${n}`, origin: "test", correlationId: issue },
      })),
    });
  }
  await store.append({
    events: [
      {
        kind: "command",
        type: "RunIssueSession",
        payload: { issueNum: 1 },
        metadata: {
          id: "command-1",
          origin: "test",
          correlationId: "command-1",
        },
      },
    ],
  });

  for (let n = 0; n < 150; n++) {
    await logs.append("run-a", [`a${n}`]);
    await logs.append("run-b", [`b${n}`, `b${n}'`]);
  }
}

beforeAll(async () => {
  for (const { name } of [source, target]) {
    await withAdmin(`drop database if exists "${name}"`);
    await withAdmin(`create database "${name}"`);
  }
  sourcePool = new Pool({ connectionString: source.url });
  targetPool = new Pool({ connectionString: target.url });
});

beforeEach(() => {
  file = testLog();
});

afterEach(async () => {
  file.remove();
  for (const pool of [sourcePool, targetPool]) {
    await pool.query("drop table if exists events, run_logs");
  }
});

afterAll(async () => {
  await sourcePool.end();
  await targetPool.end();
  for (const { name } of [source, target]) {
    await withAdmin(`drop database if exists "${name}" with (force)`);
  }
});

describe("integration: stelis copy-log", () => {
  test("copies a log from Postgres to SQLite and back, keeping every entry and run log chunk", async () => {
    await seed();
    const original = await entries(new EventStore(sourcePool));
    const originalLogs = await runLogs(new RunLogStore(sourcePool));
    expect(original).toHaveLength(1_201);
    expect(original.at(-1)!.globalPosition).toBe(1_202);

    const there = await copy(source.url, file.file);
    expect(there.code, there.output).toBe(0);
    expect(there.output).toBe("Copied 1,201 entries and 2 run logs.\n");
    expect(await entries(file.events())).toEqual(original);
    expect(await runLogs(file.runLogs())).toEqual(originalLogs);

    const back = await copy(file.file, target.url);
    expect(back.code, back.output).toBe(0);
    expect(await entries(new EventStore(targetPool))).toEqual(original);
    expect(await runLogs(new RunLogStore(targetPool))).toEqual(originalLogs);
  });

  test("an append after the copy gets the position after the highest one copied", async () => {
    await seed();
    expect((await copy(source.url, file.file)).code).toBe(0);
    expect((await copy(source.url, target.url)).code).toBe(0);

    const next = {
      events: [{ type: "IssueCreated", payload: {}, metadata: {} }],
    };
    expect(await file.events().append(next)).toEqual([
      { position: 1_203, version: null },
    ]);
    expect(await new EventStore(targetPool).append(next)).toEqual([
      { position: 1_203, version: null },
    ]);
    expect(
      await new EventStore(targetPool).append({
        ...next,
        streamId: "issue-1",
        expectedVersion: 250,
      }),
    ).toEqual([{ position: 1_204, version: 251 }]);

    const logs = new RunLogStore(targetPool);
    await logs.append("run-a", ["after the copy"]);
    expect((await logs.read("run-a")).at(-1)).toBe("after the copy");
    expect((await logs.entries()).entries[0]!.id).toBe("451");
  });

  test("refuses a target that holds an entry, and leaves it as it was", async () => {
    await seed();
    await file
      .events()
      .append({ events: [{ type: "Existing", payload: {}, metadata: {} }] });

    const result = await copy(source.url, file.file);
    expect(result.code).not.toBe(0);
    expect(result.output).toContain(
      `${file.file} already holds a log. Copy into an empty one.`,
    );
    expect((await entries(file.events())).map((row) => row.type)).toEqual([
      "Existing",
    ]);
  });

  test("refuses while another process has a log open", async () => {
    await file
      .events()
      .append({ events: [{ type: "Existing", payload: {}, metadata: {} }] });
    const unlock = lockLogFile(file.file)!;
    try {
      const result = await copy(file.file, target.url);
      expect(result.code).not.toBe(0);
      expect(result.output).toContain(
        `\`stelis start\` has ${file.file} open.`,
      );
    } finally {
      unlock();
    }
  });
});
