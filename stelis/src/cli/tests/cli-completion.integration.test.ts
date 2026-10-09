// Script completion through `stelis success` and `stelis fail` as spawned
// processes against a live server, including validation and exit codes.

import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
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
// A directory in no git repository: nothing here is about git inference.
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

// The fixture project's `rebase` step, running, whose `result` schema requires a
// `sha`.
async function rebaseStep(): Promise<string> {
  return await startRebase(server!.port);
}

async function eventTypes(): Promise<string[]> {
  const { rows } = await pool.query<{ type: string }>(
    `select type from "public"."events" order by global_position`,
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
  test("rejects data the outcome schema refuses, and takes the corrected retry", async () => {
    await startWithServer();
    const taskId = await rebaseStep();

    const rejected = await stelis(["success", "--task", taskId]);
    expect(rejected.code).not.toBe(0);
    // The field the script has to add, named as the schema names it.
    expect(rejected.output).toContain("sha");

    const succeeded = await stelis(["success", "--task", taskId, "--data", `{"sha": "abc123"}`]);
    expect(succeeded.code).toBe(0);
    expect(succeeded.output).toContain(`${taskId} succeeded`);

    const types = await eventTypes();
    expect(types).toContain("stelis.RunCompletionRejected");
    // The completion and the outcome it produced, in that order.
    const at = types.indexOf("stelis.RunSucceeded");
    expect(types.slice(at, at + 2)).toEqual([
      "stelis.RunSucceeded",
      "stelis.WorkflowStepSucceeded",
    ]);
  });

  test("reports --data that is not JSON, without touching the run", async () => {
    await startWithServer();
    const taskId = await rebaseStep();
    const before = (await eventTypes()).length;

    const mangled = await stelis(["success", "--task", taskId, "--data", "{sha: abc123}"]);

    expect(mangled.code).not.toBe(0);
    expect(mangled.output).toContain("not valid JSON");
    expect((await eventTypes()).length).toBe(before);
  });

  test("fails a run through its onFail event", async () => {
    await startWithServer();
    const taskId = await rebaseStep();

    const failed = await stelis([
      "fail",
      "--task",
      taskId,
      "--data",
      `{"reason": "the branch is gone"}`,
    ]);

    expect(failed.code).toBe(0);
    const types = await eventTypes();
    const at = types.indexOf("stelis.RunFailed");
    expect(types.slice(at, at + 2)).toEqual(["stelis.RunFailed", "stelis.WorkflowStepFailed"]);

    // No double completion, whichever way the second one is spelled.
    const again = await stelis(["success", "--task", taskId, "--data", `{"sha": "abc123"}`]);
    expect(again.code).not.toBe(0);
  });
});
