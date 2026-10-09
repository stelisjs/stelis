// `stelis start` end to end: the built binary, a fixture project, a real
// Postgres. Everything here goes through a spawned process, because the boot
// sequence, the printout and the signal handling are the thing under test.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { TaskLogStore } from "../../logs/task-log-store.js";
import { WORKFLOW_STEP_TASK_TYPE } from "../../stelisTasks.js";
import {
  killSpawned,
  runCli,
  seedRun,
  spawnCli,
  startRebase,
  startServer,
  stopCli,
  testDatabase,
  waitForOutput,
  withAdmin,
  type StartedCli,
} from "../../../test/helpers/cli.js";

const { name: testDb, url: testUrl } = testDatabase("cli_start_test");

let pool!: Pool;

// The environment a spawned `stelis start` boots against: this suite's database,
// and an ephemeral port.
const serverEnv = (env: Record<string, string> = {}) => ({
  DATABASE_URL: testUrl,
  STELIS_PORT: "0",
  ...env,
});

beforeAll(async () => {
  await withAdmin(`drop database if exists "${testDb}"`);
  await withAdmin(`create database "${testDb}"`);
  pool = new Pool({ connectionString: testUrl });
});

const dropTables = async () => {
  await pool.query(`drop table if exists "public"."events"`);
  await pool.query(`drop table if exists "public"."task_logs"`);
};

beforeEach(dropTables);

afterEach(async () => {
  killSpawned();
  await dropTables();
});

afterAll(async () => {
  await pool.end();
  // `force` because Postgres refuses to drop a database anything is still
  // connected to, and a killed `stelis start` may not have closed its pool yet.
  await withAdmin(`drop database if exists "${testDb}" with (force)`);
});

const startCli = (env: Record<string, string> = {}): Promise<StartedCli> =>
  startServer(serverEnv(env));

// Which of the tables a start creates are there.
const tables = async (): Promise<string[]> =>
  (
    await pool.query<{ table_name: string }>(
      `select table_name from information_schema.tables
       where table_schema = 'public' and table_name in ('events', 'task_logs')
       order by table_name`,
    )
  ).rows.map((row) => row.table_name);

describe("integration: stelis start", () => {
  test("keeps script completion commands and refuses removed ask, wait, answer and claim commands", async () => {
    const help = await runCli(["--help"]);
    expect(help.code).toBe(0);
    for (const command of ["success", "fail", "say", "run", "runs"]) {
      expect(help.output).toMatch(new RegExp(`^  ${command}(?: |\\[|$)`, "m"));
    }
    for (const command of ["ask", "wait", "answer", "claim"]) {
      const result = await runCli([command]);
      expect(result.code).not.toBe(0);
      expect(result.output).toContain(`unknown command '${command}'`);
    }
  });

  test("creates the schema on a first start and serves the API", async () => {
    expect(await tables()).toEqual([]);

    const cli = await startCli();
    // The log, and the table a run's output is recorded in beside it.
    expect(await tables()).toEqual(["events", "task_logs"]);

    const response = await fetch(`http://localhost:${cli.port}/api/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true });

    expect(await stopCli(cli)).toBe(0);
  });

  test("emits Started on every boot and keeps the log open for listener cleanup", async () => {
    const cwd = fileURLToPath(new URL("../../../test/fixtures/startup-project", import.meta.url));
    for (let boot = 1; boot <= 2; boot++) {
      const cli = await startServer(serverEnv(), cwd);
      await waitForOutput(cli, /listener ready/);
      expect(await stopCli(cli)).toBe(0);
      const { rows } = await pool.query<{ type: string }>(
        `select type from events order by global_position`,
      );
      expect(rows.map((row) => row.type)).toEqual(
        Array.from({ length: boot }, () => [
          "stelis.Started",
          "ListenerReady",
          "ListenerClosed",
        ]).flat(),
      );
    }
  });

  // The append registry is assembled at boot and nowhere else, and a system
  // event missing from it surfaces only when one is appended. A step's start
  // and completion write three of them, and the fixture deliberately keys a
  // project event the way `stelisEvents` keys `stelis.RunSucceeded`.
  test("registers Stelis's own events alongside the project's", async () => {
    const cli = await startCli();
    const taskId = await startRebase(cli.port);

    const succeeded = await fetch(`http://localhost:${cli.port}/api/tasks/${taskId}/success`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ data: { sha: "abc123" } }),
    });
    expect(succeeded.status).toBe(200);

    await stopCli(cli);
  });

  test("a restart reuses the schema and fails the step the last process left running", async () => {
    const taskId = await seedRun(pool, WORKFLOW_STEP_TASK_TYPE, {
      workflow: "rebase",
      command: "sleep 600",
    });

    const first = await startCli();
    await stopCli(first);

    const second = await startCli();
    // The fold, not the table, is what survived: a second `ensureSchema` on an
    // existing table would have dropped the events if it were not idempotent.
    const { rows } = await pool.query<{ type: string }>(
      `select type from "public"."events" where type != 'stelis.Started' order by global_position`,
    );
    expect(rows.map((row) => row.type)).toEqual([
      "stelis.RunStarted",
      "stelis.RunFailed",
      "stelis.WorkflowStepFailed",
    ]);
    const response = await fetch(`http://localhost:${second.port}/api/tasks/${taskId}`);
    expect(((await response.json()) as { task: { status: string } }).task.status).toBe("failed");

    await stopCli(second);
  });

  test("SIGTERM shuts down cleanly too", async () => {
    const cli = await startCli();
    expect(await stopCli(cli, "SIGTERM")).toBe(0);
  });

  // `stelis logs` reads through the API, so it needs a start to talk to.
  describe("stelis logs", () => {
    const RECORDED = ["\x1b[2m$ claude\x1b[0m\r\n", "rebased and pushed\r\n"];

    const logs = async (args: string[], cli: StartedCli) =>
      await runCli(["logs", ...args], {
        env: { STELIS_URL: `http://localhost:${cli.port}` },
      });

    test("prints what the run wrote, escape sequences included", async () => {
      const cli = await startCli();
      await new TaskLogStore(pool).append("t-1", RECORDED);

      const run = await logs(["t-1"], cli);
      expect(run.code).toBe(0);
      expect(run.output).toBe(RECORDED.join(""));

      await stopCli(cli);
    });

    test("--plain strips them, for a pipe or a file", async () => {
      const cli = await startCli();
      await new TaskLogStore(pool).append("t-1", RECORDED);

      const run = await logs(["t-1", "--plain"], cli);
      expect(run.output).toBe("$ claude\nrebased and pushed\n");

      await stopCli(cli);
    });

    test("says so, without failing, when nothing was recorded for the task", async () => {
      const cli = await startCli();

      const run = await logs(["t-nothing"], cli);
      // Not a failure: a task worked by a human has no run.
      expect(run.code).toBe(0);
      expect(run.output).toContain('No run output recorded for task "t-nothing"');

      await stopCli(cli);
    });

    test("without a task id it prints its usage", async () => {
      const cli = await startCli();

      const run = await logs([], cli);
      expect(run.code).toBe(1);
      expect(run.output).toContain("Usage: stelis logs <task-id>");

      await stopCli(cli);
    });
  });

  test("without Postgres it prints the docker-compose hint and exits non-zero", async () => {
    // Port 1 is privileged and unbound: the connection is refused rather than
    // hanging, which is exactly the "Postgres is not running" case.
    const cli = spawnCli(["start"], {
      env: serverEnv({ DATABASE_URL: "postgres://stelis:stelis@127.0.0.1:1/stelis" }),
    });
    const code = await cli.exited;

    expect(code).not.toBe(0);
    expect(cli.output()).toContain("docker compose up -d");
    // The password must not travel into a terminal along with it.
    expect(cli.output()).not.toContain("stelis:stelis@");
  });
});
