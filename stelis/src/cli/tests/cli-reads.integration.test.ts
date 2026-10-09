// The read-side CLI end to end: `stelis events` and `stelis task` as spawned
// processes against a live `stelis start`: the debugging session the commands
// exist for, with no database client in reach.

import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { Pool } from "pg";
import type { Envelope } from "../../event-store/event.js";
import { WORKFLOW_STEP_TASK_TYPE } from "../../stelisTasks.js";
import {
  killSpawned,
  runCli,
  seedRun,
  startRebase,
  startServer,
  testDatabase,
  withAdmin,
  type StartedCli,
} from "../../../test/helpers/cli.js";

const { name: testDb, url: testUrl } = testDatabase("cli_reads_test");

let pool!: Pool;
let neutralDir!: string;
let server: StartedCli | undefined;

async function stelis(args: string[]) {
  return await runCli(args, {
    cwd: neutralDir,
    env: { STELIS_URL: `http://localhost:${server!.port}` },
  });
}

async function startWithServer(): Promise<StartedCli> {
  server = await startServer({ DATABASE_URL: testUrl, STELIS_PORT: "0" });
  return server;
}

async function post(path: string, body: unknown): Promise<Response> {
  return await fetch(`http://localhost:${server!.port}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeAll(async () => {
  await withAdmin(`drop database if exists "${testDb}"`);
  await withAdmin(`create database "${testDb}"`);
  pool = new Pool({ connectionString: testUrl });
  neutralDir = await mkdtemp(join(tmpdir(), "stelis-reads-"));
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

describe("integration: stelis events", () => {
  test("prints the recent log, and a type filter composes with a payload filter", async () => {
    await startWithServer();
    const rebaseId = await startRebase(server!.port);
    await post(`/api/tasks/${rebaseId}/success`, { data: { sha: "abc123" } });

    const all = await stelis(["events"]);
    expect(all.code).toBe(0);
    expect(all.output).toContain("POSITION");
    expect(all.output).toContain("stelis.RunStarted");
    expect(all.output).toContain("stelis.RunSucceeded");
    expect(all.output).toContain("stelis.WorkflowStepSucceeded");

    const filtered = await stelis([
      "events",
      "--type",
      "stelis.RunStarted",
      "--taskId",
      rebaseId,
      "--json",
    ]);
    expect(filtered.code).toBe(0);
    const envelopes = JSON.parse(filtered.output) as Envelope[];
    expect(envelopes).toHaveLength(1);
    expect(envelopes[0]!.payload).toMatchObject({
      taskId: rebaseId,
      taskType: WORKFLOW_STEP_TASK_TYPE,
    });
  });

  test("--last keeps only the end of the log", async () => {
    await seedRun(pool, WORKFLOW_STEP_TASK_TYPE, { workflow: "rebase", command: "one" });
    await seedRun(pool, WORKFLOW_STEP_TASK_TYPE, { workflow: "rebase", command: "two" });
    await seedRun(pool, WORKFLOW_STEP_TASK_TYPE, { workflow: "rebase", command: "three" });
    await startWithServer();

    const everything = JSON.parse((await stelis(["events", "--from", "0", "--json"])).output);
    const lastTwo = JSON.parse((await stelis(["events", "--last", "2", "--json"])).output);
    expect((lastTwo as Envelope[]).map((envelope) => envelope.position)).toEqual(
      (everything as Envelope[]).slice(-2).map((envelope) => envelope.position),
    );
    expect(everything.length).toBeGreaterThan(2);
  });
});

describe("integration: stelis task", () => {
  test("shows a running and a finished run", async () => {
    await startWithServer();
    const rebaseId = await startRebase(server!.port);

    const running = await stelis(["task", rebaseId]);
    expect(running.code).toBe(0);
    expect(running.output).toContain("running");
    expect(running.output).toMatch(/started\s+\d{4}-\d{2}-\d{2}T/);
    expect(running.output).toContain("sleep 600");

    await post(`/api/tasks/${rebaseId}/success`, { data: { sha: "abc123" } });
    const finished = await stelis(["task", rebaseId]);
    expect(finished.output).toContain("succeeded");
    expect(finished.output).toContain("abc123");
    expect(finished.output).toContain(`stelis logs ${rebaseId}`);
  });

  test("names the workflow instance that started the run", async () => {
    const taskId = await seedRun(
      pool,
      WORKFLOW_STEP_TASK_TYPE,
      { workflow: "flow", command: "true" },
      "flow-1",
    );
    await startWithServer();

    const detail = await stelis(["task", taskId]);
    expect(detail.output).toContain("workflow");
    expect(detail.output).toContain("flow-1");
  });

  test("says when there is no such run", async () => {
    await startWithServer();

    const missing = await stelis(["task", "no-such-task"]);
    expect(missing.code).toBe(1);
    expect(missing.output).toContain('Unknown task "no-such-task"');
  });
});
