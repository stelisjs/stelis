// The in-session CLI end to end: `orchid ask`, `orchid wait`, `orchid success` and
// `orchid fail` as spawned processes against a live `orchid start`. Blocking,
// resumption and exit codes are the thing under test, so nothing here is called
// in-process.

import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { Pool } from "pg";
import {
  killSpawned,
  runCli,
  seedPendingTask,
  spawnCli,
  startServer,
  testDatabase,
  waitForOutput,
  withAdmin,
  type SpawnedCli,
  type StartedCli,
} from "../../../test/helpers/cli.js";

const { name: testDb, url: testUrl } = testDatabase("cli_agent_test");

let pool!: Pool;
// A directory in no git repository: nothing here is about git inference.
let neutralDir!: string;
let server: StartedCli | undefined;

const ASKED = /asked ([0-9a-f-]{36})/;

function serverEnv(): Record<string, string> {
  return { ORCHID_URL: `http://localhost:${server!.port}` };
}

async function orchid(args: string[], env: Record<string, string> = {}) {
  return await runCli(args, { cwd: neutralDir, env: { ...serverEnv(), ...env } });
}

function backgroundOrchid(args: string[], env: Record<string, string> = {}): SpawnedCli {
  return spawnCli(args, { cwd: neutralDir, env: { ...serverEnv(), ...env } });
}

async function startWithServer(): Promise<StartedCli> {
  server = await startServer({ DATABASE_URL: testUrl, ORCHID_PORT: "0" });
  return server;
}

// A pending task of the fixture project's `rebase` type, whose success outcome
// requires a `sha` the task's input does not carry.
async function seedRebase(prompt = "Rebase web onto main."): Promise<string> {
  return await seedPendingTask(pool, "rebase", { repo: "web", branch: "feature-x", prompt });
}

async function eventTypes(): Promise<string[]> {
  const { rows } = await pool.query<{ type: string }>(
    `select type from "public"."events" order by global_position`,
  );
  return rows.map((row) => row.type);
}

async function dispatchedAsks(): Promise<number> {
  const { rows } = await pool.query(
    `select count(*) from "public"."events"
      where type = 'orchid.TaskDispatched' and payload->>'taskType' = 'orchid.ask'`,
  );
  return Number(rows[0].count);
}

// Whether a spawned command is still running — a blocking one has not answered
// and has not given up either.
async function stillRunning(cli: SpawnedCli): Promise<boolean> {
  let exited = false;
  void cli.exited.then(() => (exited = true));
  await new Promise((resolve) => setTimeout(resolve, 300));
  return !exited;
}

beforeAll(async () => {
  await withAdmin(`drop database if exists "${testDb}"`);
  await withAdmin(`create database "${testDb}"`);
  pool = new Pool({ connectionString: testUrl });
  neutralDir = await mkdtemp(join(tmpdir(), "orchid-agent-"));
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

describe("integration: orchid ask", () => {
  test("blocks until a human answers, then prints the answers", async () => {
    const taskId = await seedRebase();
    await startWithServer();
    expect((await orchid(["claim", taskId])).code).toBe(0);

    const asking = backgroundOrchid([
      "ask",
      "--task",
      taskId,
      "--q",
      "keep=keep both sides of the conflict?",
    ]);
    const [, askId] = await waitForOutput(asking, ASKED);
    // Nobody has answered, so the session is still sitting there.
    expect(await stillRunning(asking)).toBe(true);

    const answered = await orchid(["answer", askId, "--keep", "yes, keep both"]);
    expect(answered.code).toBe(0);

    expect(await asking.exited).toBe(0);
    expect(asking.output()).toContain("keep: yes, keep both");
  });

  test("poses several questions as one ask, answered in one round trip", async () => {
    const taskId = await seedRebase();
    await startWithServer();

    const asking = backgroundOrchid([
      "ask",
      "--task",
      taskId,
      "--q",
      "keep=keep both sides?",
      "--q",
      "style=tabs or spaces?",
    ]);
    const [, askId] = await waitForOutput(asking, ASKED);

    // One form for the human: both questions are on the one ask task.
    expect(await dispatchedAsks()).toBe(1);
    const listed = await orchid(["tasks", "--type", "orchid.ask"]);
    expect(listed.output).toContain("keep both sides?");
    expect(listed.output).toContain("tabs or spaces?");

    expect(
      (await orchid(["answer", askId, "--keep", "yes", "--style", "tabs"])).code,
    ).toBe(0);

    expect(await asking.exited).toBe(0);
    expect(asking.output()).toContain("keep: yes");
    expect(asking.output()).toContain("style: tabs");
  });

  // What the generated prompt tells a session to do when its tool call times
  // out: the ask is dispatched already, so resuming must not ask again.
  test("a killed ask is resumed by `orchid wait`, without asking twice", async () => {
    const taskId = await seedRebase();
    await startWithServer();

    const asking = backgroundOrchid(["ask", "--task", taskId, "--q", "keep=keep both sides?"]);
    const [, askId] = await waitForOutput(asking, ASKED);
    asking.child.kill("SIGKILL");
    await asking.exited;

    const waiting = backgroundOrchid(["wait", askId]);
    expect(await stillRunning(waiting)).toBe(true);
    expect((await orchid(["answer", askId, "--keep", "yes, keep both"])).code).toBe(0);

    expect(await waiting.exited).toBe(0);
    expect(waiting.output()).toContain("keep: yes, keep both");
    expect(await dispatchedAsks()).toBe(1);
  });

  // Completing a task abandons the questions open against it, and a session
  // waiting on one has to hear that rather than wait forever.
  test("reports an ask its parent task outlived", async () => {
    const taskId = await seedRebase();
    await startWithServer();

    const asking = backgroundOrchid(["ask", "--task", taskId, "--q", "keep=keep both sides?"]);
    await waitForOutput(asking, ASKED);

    expect((await orchid(["success", "--task", taskId, "--data", `{"sha": "abc123"}`])).code).toBe(
      0,
    );

    expect(await asking.exited).not.toBe(0);
    expect(asking.output()).toContain("before the questions were answered");
  });

  test("refuses a repeated question key, and asks nothing", async () => {
    const taskId = await seedRebase();
    await startWithServer();

    const repeated = await orchid([
      "ask",
      "--task",
      taskId,
      "--q",
      "keep=keep both?",
      "--q",
      "keep=really?",
    ]);

    expect(repeated.code).not.toBe(0);
    expect(repeated.output).toContain("more than once");
    expect(await dispatchedAsks()).toBe(0);
  });

  test("reports a task that cannot be asked against", async () => {
    await startWithServer();

    const unknown = await orchid(["ask", "--task", "t-nope", "--q", "keep=keep both?"]);

    expect(unknown.code).not.toBe(0);
    expect(unknown.output).toContain("t-nope");
  });
});

describe("integration: orchid success / orchid fail", () => {
  test("rejects data the outcome schema refuses, and takes the corrected retry", async () => {
    const taskId = await seedRebase();
    await startWithServer();
    expect((await orchid(["claim", taskId])).code).toBe(0);

    const rejected = await orchid(["success", "--task", taskId]);
    expect(rejected.code).not.toBe(0);
    // The field the agent has to add, named as the schema names it.
    expect(rejected.output).toContain("sha");

    const succeeded = await orchid(["success", "--task", taskId, "--data", `{"sha": "abc123"}`]);
    expect(succeeded.code).toBe(0);
    expect(succeeded.output).toContain(`${taskId} succeeded`);

    const types = await eventTypes();
    expect(types).toContain("orchid.TaskCompletionRejected");
    // The completion and the outcome it produced, in that order.
    expect(types.slice(-2)).toEqual(["orchid.TaskSucceeded", "BranchRebased"]);
  });

  test("reports --data that is not JSON, without touching the task", async () => {
    const taskId = await seedRebase();
    await startWithServer();
    const before = (await eventTypes()).length;

    const mangled = await orchid(["success", "--task", taskId, "--data", "{sha: abc123}"]);

    expect(mangled.code).not.toBe(0);
    expect(mangled.output).toContain("not valid JSON");
    expect((await eventTypes()).length).toBe(before);
  });

  test("fails a task through its onFail event", async () => {
    const taskId = await seedRebase();
    await startWithServer();

    const failed = await orchid([
      "fail",
      "--task",
      taskId,
      "--data",
      `{"reason": "the branch is gone"}`,
    ]);

    expect(failed.code).toBe(0);
    expect((await eventTypes()).slice(-2)).toEqual(["orchid.TaskFailed", "RebaseFailed"]);

    // No double completion, whichever way the second one is spelled.
    const again = await orchid(["success", "--task", taskId, "--data", `{"sha": "abc123"}`]);
    expect(again.code).not.toBe(0);
  });
});
