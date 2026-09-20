// `stelis start` end to end: the built binary, a fixture project, a real
// Postgres. Everything here goes through a spawned process, because the boot
// sequence, the printout and the signal handling are the thing under test.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { TaskLogStore } from "../../logs/task-log-store.js";
import {
  killSpawned,
  runCli,
  seedPendingTask,
  spawnCli,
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
  test("keeps script completion commands and refuses removed ask, wait, and answer commands", async () => {
    const help = await runCli(["--help"]);
    expect(help.code).toBe(0);
    for (const command of ["success", "fail", "say", "run", "claim"]) {
      expect(help.output).toMatch(new RegExp(`^  ${command}(?: |\\[|$)`, "m"));
    }
    for (const command of ["ask", "wait", "answer"]) {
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

  test("counts a pre-seeded pending task and points at the command that lists it", async () => {
    await seedPendingTask(pool, "rebase", { repo: "overleaf/web", branch: "feat-x" });

    const cli = await startCli();
    // The pending line follows the line the start is detected by, so it has to
    // arrive before the whole summary can be read.
    await waitForOutput(cli, /pending tasks:/);
    const summary = cli.output();

    expect(summary).toContain("pending tasks: 1");
    expect(summary).toContain("stelis tasks --status pending");

    await stopCli(cli);
  });

  // The append registry is assembled at boot and nowhere else, and a system
  // event missing from it surfaces only when one is appended. A claim followed
  // by a completion writes three of them, and the fixture deliberately keys a
  // project event the way `stelisEvents` keys `stelis.TaskSucceeded`.
  test("registers Stelis's own events alongside the project's", async () => {
    const taskId = await seedPendingTask(pool, "rebase", {
      repo: "overleaf/web",
      branch: "feat-x",
    });

    const cli = await startCli();
    const post = (path: string, body: unknown) =>
      fetch(`http://localhost:${cli.port}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });

    const claimed = await post("/api/tasks/claim", { taskId });
    expect(claimed.status).toBe(200);
    expect(await claimed.json()).toMatchObject({ taskId, taskType: "rebase" });

    const succeeded = await post(`/api/tasks/${taskId}/success`, { data: { sha: "abc123" } });
    expect(succeeded.status).toBe(200);

    await stopCli(cli);
  });

  test("a restart reuses the schema and still counts the pending task", async () => {
    await seedPendingTask(pool, "rebase", { repo: "overleaf/web", branch: "feat-x" });

    const first = await startCli();
    await stopCli(first);

    const second = await startCli();
    await waitForOutput(second, /pending tasks:/);
    expect(second.output()).toContain("pending tasks: 1");
    // The fold, not the table, is what survived: a second `ensureSchema` on an
    // existing table would have dropped the event if it were not idempotent.
    const events = await pool.query(
      `select count(*) from "public"."events" where type != 'stelis.Started'`,
    );
    expect(Number(events.rows[0].count)).toBe(1);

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
