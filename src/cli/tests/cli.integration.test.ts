// `orchid start` end to end: the built binary, a fixture project, a real
// Postgres. Everything here goes through a spawned process, because the boot
// sequence, the printout and the signal handling are the thing under test.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { Pool } from "pg";
import {
  killSpawned,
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

// The environment a spawned `orchid start` boots against: this suite's database,
// and an ephemeral port.
const serverEnv = (env: Record<string, string> = {}) => ({
  DATABASE_URL: testUrl,
  ORCHID_PORT: "0",
  ...env,
});

beforeAll(async () => {
  await withAdmin(`drop database if exists "${testDb}"`);
  await withAdmin(`create database "${testDb}"`);
  pool = new Pool({ connectionString: testUrl });
});

beforeEach(async () => {
  await pool.query(`drop table if exists "public"."events"`);
});

afterEach(async () => {
  killSpawned();
  await pool.query(`drop table if exists "public"."events"`);
});

afterAll(async () => {
  await pool.end();
  // `force` because Postgres refuses to drop a database anything is still
  // connected to, and a killed `orchid start` may not have closed its pool yet.
  await withAdmin(`drop database if exists "${testDb}" with (force)`);
});

const startCli = (env: Record<string, string> = {}): Promise<StartedCli> =>
  startServer(serverEnv(env));

describe("integration: orchid start", () => {
  test("creates the schema on a first start and serves the API", async () => {
    const tables = async () =>
      (
        await pool.query(
          `select 1 from information_schema.tables where table_schema = 'public' and table_name = 'events'`,
        )
      ).rowCount;
    expect(await tables()).toBe(0);

    const cli = await startCli();
    expect(await tables()).toBe(1);

    const response = await fetch(`http://localhost:${cli.port}/api/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true });

    expect(await stopCli(cli)).toBe(0);
  });

  test("prints a pre-seeded pending task with its input and claim hint", async () => {
    const taskId = await seedPendingTask(pool, "rebase", {
      repo: "overleaf/web",
      branch: "feat-x",
    });

    const cli = await startCli();
    // The pending block follows the line the start is detected by, so the last of
    // it has to arrive before the whole summary can be read.
    await waitForOutput(cli, new RegExp(`→ orchid claude ${taskId}`));
    const summary = cli.output();

    expect(summary).toContain("pending tasks: 1");
    expect(summary).toContain(`${taskId}  rebase`);
    expect(summary).toContain(`repo: "overleaf/web"`);
    expect(summary).toContain(`branch: "feat-x"`);
    expect(summary).toContain(`→ orchid claude ${taskId}`);

    await stopCli(cli);
  });

  // The append registry is assembled at boot and nowhere else, and a system
  // event missing from it surfaces only when one is appended. A claim followed
  // by a completion writes three of them — and the fixture deliberately keys a
  // project event the way `orchidEvents` keys `orchid.TaskSucceeded`.
  test("registers Orchid's own events alongside the project's", async () => {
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

  test("a restart reuses the schema and re-lists the still-pending task", async () => {
    const taskId = await seedPendingTask(pool, "rebase", {
      repo: "overleaf/web",
      branch: "feat-x",
    });

    const first = await startCli();
    await stopCli(first);

    const second = await startCli();
    await waitForOutput(second, new RegExp(`→ orchid claude ${taskId}`));
    expect(second.output()).toContain("pending tasks: 1");
    // The fold, not the table, is what survived: a second `ensureSchema` on an
    // existing table would have dropped the event if it were not idempotent.
    const events = await pool.query(`select count(*) from "public"."events"`);
    expect(Number(events.rows[0].count)).toBe(1);

    await stopCli(second);
  });

  test("SIGTERM shuts down cleanly too", async () => {
    const cli = await startCli();
    expect(await stopCli(cli, "SIGTERM")).toBe(0);
  });

  test("without Postgres it prints the docker-compose hint and exits non-zero", async () => {
    // Port 1 is privileged and unbound: the connection is refused rather than
    // hanging, which is exactly the "Postgres is not running" case.
    const cli = spawnCli(["start"], {
      env: serverEnv({ DATABASE_URL: "postgres://orchid:orchid@127.0.0.1:1/orchid" }),
    });
    const code = await cli.exited;

    expect(code).not.toBe(0);
    expect(cli.output()).toContain("docker compose up -d");
    // The password must not travel into a terminal along with it.
    expect(cli.output()).not.toContain("orchid:orchid@");
  });
});
