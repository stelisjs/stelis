import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { RunLogStore } from "../../adapters/postgres/run-log-store.js";
import { STEP_RUN_TYPE } from "../../core/system/definitions/stelis-runs.js";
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
  await pool.query(`drop table if exists "public"."run_logs"`);
};

beforeEach(dropTables);

afterEach(async () => {
  killSpawned();
  await dropTables();
});

afterAll(async () => {
  await pool.end();
  await withAdmin(`drop database if exists "${testDb}" with (force)`);
});

const startCli = (env: Record<string, string> = {}): Promise<StartedCli> =>
  startServer(serverEnv(env));

const tables = async (): Promise<string[]> =>
  (
    await pool.query<{ table_name: string }>(
      `select table_name from information_schema.tables
       where table_schema = 'public' and table_name in ('events', 'run_logs')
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
    expect(await tables()).toEqual(["events", "run_logs"]);

    const response = await fetch(`http://localhost:${cli.port}/api/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true });

    expect(await stopCli(cli)).toBe(0);
  });

  test("emits Started on every boot and keeps the log open while a handler cleans up at shutdown", async () => {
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
          "Listen",
          "ListenerReady",
          "ListenerClosed",
          "stelis.CommandFailed",
        ]).flat(),
      );
    }
  });

  test("each process runs the process managers of its groups, and a group with process managers runs once", async () => {
    const cwd = fileURLToPath(new URL("../../../test/fixtures/groups-project", import.meta.url));
    const env = serverEnv();
    const laptop = spawnCli(["start", "myMac", "--name", "laptop"], { cwd, env });
    await waitForOutput(laptop, /myMac\s+process managers listenForMessages/);
    expect(laptop.output()).not.toContain("startNextStage");

    const api = spawnCli(["start", "--api", "local"], { cwd, env });
    await waitForOutput(api, /local\s+process managers startNextStage\n\s+handlers StartStage/);
    await waitForOutput(laptop, /listening for messages/);
    expect(api.output()).not.toContain("listenForMessages");

    const desktop = spawnCli(["start", "myMac", "--name", "desktop"], { cwd, env });
    expect(await desktop.exited).not.toBe(0);
    expect(desktop.output()).toContain(
      'Group "myMac" holds process managers and already runs in "laptop".',
    );

    expect(await stopCli(api)).toBe(0);
    expect(await stopCli(laptop)).toBe(0);
  });

  test("the process that runs the group listing the chat handlers hosts the bots", async () => {
    const cwd = fileURLToPath(new URL("../../../test/fixtures/groups-project", import.meta.url));
    const env = serverEnv();
    const laptop = spawnCli(["start", "myMac", "--name", "laptop"], { cwd, env });
    await waitForOutput(laptop, /bots\s+echo/);
    const api = spawnCli(["start", "--api", "local"], { cwd, env });
    const [, port] = await waitForOutput(api, /stelis server\s+http:\/\/localhost:(\d+)/);
    await waitForOutput(api, /local\s+process managers startNextStage/);
    expect(api.output()).not.toMatch(/^bots/m);
    const base = `http://localhost:${port}`;

    const sent = await fetch(`${base}/api/commands?await=1`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "stelis.SendChatMessage",
        payload: { bot: "echo", content: "ping" },
      }),
    });
    const outcome = (await sent.json()) as { status: string; result: { chatId: string } };
    expect(outcome.status).toBe("done");
    const input = encodeURIComponent(JSON.stringify({ chatId: outcome.result.chatId }));
    await expect
      .poll(
        async () => {
          const read = await fetch(`${base}/api/queries/stelis.ReadChat?input=${input}`);
          const { messages } = (await read.json()) as {
            messages: { from: string; content: string }[];
          };
          return messages.map((message) => `${message.from}:${message.content}`);
        },
        { timeout: 15_000 },
      )
      .toEqual(["user:ping", "bot:pong"]);

    expect(await stopCli(api)).toBe(0);
    expect(await stopCli(laptop)).toBe(0);
  });

  test("registers Stelis's own events alongside the project's", async () => {
    const cli = await startCli();
    const runId = await startRebase(cli.port);

    const succeeded = await fetch(`http://localhost:${cli.port}/api/runs/${runId}/success`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ data: { sha: "abc123" } }),
    });
    expect(succeeded.status).toBe(200);

    await stopCli(cli);
  });

  test("a restart reuses the schema and fails the step the last process left running", async () => {
    const runId = await seedRun(pool, STEP_RUN_TYPE, {
      commandId: "cmd-1",
      handler: "Rebase",
      command: "sleep 600",
    });

    const first = await startCli();
    await stopCli(first);

    const second = await startCli();
    const { rows } = await pool.query<{ type: string }>(
      `select type from "public"."events" where type != 'stelis.Started' order by global_position`,
    );
    expect(rows.map((row) => row.type)).toEqual(["stelis.RunStarted", "stelis.RunFailed"]);
    const response = await fetch(`http://localhost:${second.port}/api/runs/${runId}`);
    expect(((await response.json()) as { run: { status: string } }).run.status).toBe("failed");

    await stopCli(second);
  });

  test("SIGTERM shuts down cleanly too", async () => {
    const cli = await startCli();
    expect(await stopCli(cli, "SIGTERM")).toBe(0);
  });

  describe("stelis logs", () => {
    const RECORDED = ["\x1b[2m$ claude\x1b[0m\r\n", "rebased and pushed\r\n"];

    const logs = async (args: string[], cli: StartedCli) =>
      await runCli(["logs", ...args], {
        env: { STELIS_URL: `http://localhost:${cli.port}` },
      });

    test("prints what the run wrote, escape sequences included", async () => {
      const cli = await startCli();
      await new RunLogStore(pool).append("t-1", RECORDED);

      const run = await logs(["t-1"], cli);
      expect(run.code).toBe(0);
      expect(run.output).toBe(RECORDED.join(""));

      await stopCli(cli);
    });

    test("--plain strips them, for a pipe or a file", async () => {
      const cli = await startCli();
      await new RunLogStore(pool).append("t-1", RECORDED);

      const run = await logs(["t-1", "--plain"], cli);
      expect(run.output).toBe("$ claude\nrebased and pushed\n");

      await stopCli(cli);
    });

    test("says so, without failing, when nothing was recorded for the run", async () => {
      const cli = await startCli();

      const run = await logs(["t-nothing"], cli);
      expect(run.code).toBe(0);
      expect(run.output).toContain('No run output recorded for run "t-nothing"');

      await stopCli(cli);
    });

    test("without a run id it prints its usage", async () => {
      const cli = await startCli();

      const run = await logs([], cli);
      expect(run.code).toBe(1);
      expect(run.output).toContain("Usage: stelis logs <run-id>");

      await stopCli(cli);
    });
  });

  test("without Postgres it prints the docker-compose hint and exits non-zero", async () => {
    const refusedPostgresUrl = "postgres://stelis:stelis@127.0.0.1:1/stelis";
    const cli = spawnCli(["start"], {
      env: serverEnv({ DATABASE_URL: refusedPostgresUrl }),
    });
    const code = await cli.exited;

    expect(code).not.toBe(0);
    expect(cli.output()).toContain("docker compose up -d");
    expect(cli.output()).not.toContain("stelis:stelis@");
  });
});
