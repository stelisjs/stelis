import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { Pool } from "pg";
import {
  killSpawned,
  runCli,
  startRebase,
  startServer,
  testDatabase,
  withAdmin,
  type StartedCli,
} from "../../../test/helpers/cli.js";

const { name: testDb, url: testUrl } = testDatabase("cli_completion_test");

let pool!: Pool;
let neutralDir!: string;
let server: StartedCli | undefined;

function serverEnv(): Record<string, string> {
  return { STELIS_URL: `http://localhost:${server!.port}` };
}

async function stelis(args: string[], env: Record<string, string> = {}) {
  return await runCli(args, { cwd: neutralDir, env: { ...serverEnv(), ...env } });
}

async function startWithServer(): Promise<StartedCli> {
  server = await startServer({ DATABASE_URL: testUrl, STELIS_PORT: "0" });
  return server;
}

async function rebaseStep(): Promise<string> {
  return await startRebase(server!.port);
}

async function eventTypes(): Promise<string[]> {
  const { rows } = await pool.query<{ type: string }>(
    `select type from "public"."events" order by global_position`,
  );
  return rows.map((row) => row.type);
}

async function runEventTypes(runId: string): Promise<string[]> {
  const { rows } = await pool.query<{ type: string }>(
    `select type from "public"."events"
     where metadata ->> 'runId' = $1 and type != 'stelis.StepExited'
     order by global_position`,
    [runId],
  );
  return rows.map((row) => row.type);
}

beforeAll(async () => {
  await withAdmin(`drop database if exists "${testDb}"`);
  await withAdmin(`create database "${testDb}"`);
  pool = new Pool({ connectionString: testUrl });
  neutralDir = await mkdtemp(join(tmpdir(), "stelis-completion-"));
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

describe("integration: stelis success / stelis fail", () => {
  test("rejects data the run type's schema refuses, and takes the corrected retry", async () => {
    await startWithServer();
    const runId = await rebaseStep();

    const rejected = await stelis(["fail", "--run", runId, "--data", `{"exitCode": "two"}`]);
    expect(rejected.code).not.toBe(0);
    expect(rejected.output).toContain("exitCode");

    const succeeded = await stelis(["success", "--run", runId, "--data", `{"sha": "abc123"}`]);
    expect(succeeded.code).toBe(0);
    expect(succeeded.output).toContain(`${runId} succeeded`);

    expect(await runEventTypes(runId)).toEqual([
      "stelis.RunStarted",
      "stelis.RunCompletionRejected",
      "stelis.RunSucceeded",
    ]);
  });

  test("reports --data that is not JSON, without touching the run", async () => {
    await startWithServer();
    const runId = await rebaseStep();
    const before = (await eventTypes()).length;

    const mangled = await stelis(["success", "--run", runId, "--data", "{sha: abc123}"]);

    expect(mangled.code).not.toBe(0);
    expect(mangled.output).toContain("not valid JSON");
    expect((await eventTypes()).length).toBe(before);
  });

  test("fails a run with stelis.RunFailed alone", async () => {
    await startWithServer();
    const runId = await rebaseStep();

    const failed = await stelis([
      "fail",
      "--run",
      runId,
      "--data",
      `{"reason": "the branch is gone"}`,
    ]);

    expect(failed.code).toBe(0);
    expect(await runEventTypes(runId)).toEqual(["stelis.RunStarted", "stelis.RunFailed"]);

    const doubleCompletion = await stelis([
      "success",
      "--run",
      runId,
      "--data",
      `{"sha": "abc123"}`,
    ]);
    expect(doubleCompletion.code).not.toBe(0);
  });
});
