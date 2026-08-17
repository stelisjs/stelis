// The read-side CLI end to end: `orchid events` and `orchid task` as spawned
// processes against a live `orchid start` — the debugging session the commands
// exist for, with no database client in reach.

import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { Pool } from "pg";
import { uuidv7 } from "uuidv7";
import { EventLog } from "../../event-store/event-log.js";
import { EventStore } from "../../event-store/event-store.js";
import { buildEventRegistry, type Envelope } from "../../event-store/event.js";
import { orchidEvents, TaskDispatched } from "../../orchidEvents.js";
import {
  killSpawned,
  runCli,
  seedPendingTask,
  startServer,
  testDatabase,
  withAdmin,
  type StartedCli,
} from "../../../test/helpers/cli.js";

const { name: testDb, url: testUrl } = testDatabase("cli_reads_test");

let pool!: Pool;
let neutralDir!: string;
let server: StartedCli | undefined;

async function orchid(args: string[]) {
  return await runCli(args, {
    cwd: neutralDir,
    env: { ORCHID_URL: `http://localhost:${server!.port}` },
  });
}

async function startWithServer(): Promise<StartedCli> {
  server = await startServer({ DATABASE_URL: testUrl, ORCHID_PORT: "0" });
  return server;
}

async function api(path: string, body?: unknown): Promise<Response> {
  return await fetch(`http://localhost:${server!.port}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

// A dispatch the way a pipeline records one, which `seedPendingTask` does not:
// the envelope carries the instance's id.
async function seedPipelineTask(
  taskType: string,
  input: Record<string, unknown>,
  pipelineId: string,
): Promise<string> {
  const store = new EventStore(pool);
  await store.ensureSchema();
  const log = new EventLog({ store, registry: buildEventRegistry(orchidEvents) });
  const taskId = uuidv7();
  await log.append(TaskDispatched.create({ taskId, taskType, input }), {
    origin: `pipeline:flow:${pipelineId}`,
    taskId,
    pipelineId,
  });
  return taskId;
}

beforeAll(async () => {
  await withAdmin(`drop database if exists "${testDb}"`);
  await withAdmin(`create database "${testDb}"`);
  pool = new Pool({ connectionString: testUrl });
  neutralDir = await mkdtemp(join(tmpdir(), "orchid-reads-"));
});

beforeEach(async () => {
  await pool.query(`drop table if exists "public"."events"`);
});

afterEach(async () => {
  server = undefined;
  killSpawned();
  await pool.query(`drop table if exists "public"."events"`);
});

afterAll(async () => {
  await pool.end();
  await withAdmin(`drop database if exists "${testDb}" with (force)`);
});

describe("integration: orchid events", () => {
  test("prints the recent log, and a type filter composes with a payload filter", async () => {
    const rebaseId = await seedPendingTask(pool, "rebase", { repo: "acme/web", branch: "feat-x" });
    await seedPendingTask(pool, "chore", { prompt: "Tidy the changelog." });
    await startWithServer();
    await api("/api/tasks/claim", { taskId: rebaseId, origin: `session:${rebaseId}` });
    await api(`/api/tasks/${rebaseId}/success`, { data: { sha: "abc123" } });

    const all = await orchid(["events"]);
    expect(all.code).toBe(0);
    expect(all.output).toContain("POSITION");
    expect(all.output).toContain("orchid.TaskDispatched");
    expect(all.output).toContain("orchid.TaskSucceeded");
    expect(all.output).toContain("BranchRebased");

    const filtered = await orchid([
      "events",
      "--type",
      "orchid.TaskDispatched",
      "--taskId",
      rebaseId,
      "--json",
    ]);
    expect(filtered.code).toBe(0);
    const envelopes = JSON.parse(filtered.output) as Envelope[];
    expect(envelopes).toHaveLength(1);
    expect(envelopes[0]!.payload).toMatchObject({ taskId: rebaseId, taskType: "rebase" });
  });

  test("--last keeps only the end of the log", async () => {
    await seedPendingTask(pool, "rebase", { repo: "acme/web", branch: "one" });
    await seedPendingTask(pool, "rebase", { repo: "acme/web", branch: "two" });
    await seedPendingTask(pool, "rebase", { repo: "acme/web", branch: "three" });
    await startWithServer();

    const lastTwo = await orchid(["events", "--last", "2", "--json"]);
    const envelopes = JSON.parse(lastTwo.output) as Envelope[];
    expect(envelopes.map((envelope) => envelope.position)).toEqual([2, 3]);
  });
});

describe("integration: orchid task", () => {
  test("shows a pending, a claimed and a finished run", async () => {
    const rebaseId = await seedPendingTask(pool, "rebase", { repo: "acme/web", branch: "feat-x" });
    const choreId = await seedPendingTask(pool, "chore", { prompt: "Tidy the changelog." });
    await startWithServer();

    const pending = await orchid(["task", choreId]);
    expect(pending.code).toBe(0);
    expect(pending.output).toContain("pending");
    expect(pending.output).toContain("Tidy the changelog.");

    await api("/api/tasks/claim", { taskId: rebaseId, origin: `session:${rebaseId}` });
    const claimed = await orchid(["task", rebaseId]);
    expect(claimed.output).toContain("running");
    expect(claimed.output).toContain(`session:${rebaseId}`);

    await api(`/api/tasks/${rebaseId}/success`, { data: { sha: "abc123" } });
    const finished = await orchid(["task", rebaseId]);
    expect(finished.output).toContain("succeeded");
    expect(finished.output).toContain("abc123");
    expect(finished.output).toContain(`orchid logs ${rebaseId}`);
  });

  test("names the pipeline instance that dispatched the task", async () => {
    const taskId = await seedPipelineTask("groom", { repo: "acme/web" }, "flow-1");
    await startWithServer();

    const detail = await orchid(["task", taskId]);
    expect(detail.output).toContain("pipeline");
    expect(detail.output).toContain("flow-1");
  });

  test("says when there is no such task", async () => {
    await startWithServer();

    const missing = await orchid(["task", "no-such-task"]);
    expect(missing.code).toBe(1);
    expect(missing.output).toContain('Unknown task "no-such-task"');
  });
});
