import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
import { createServer, type AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { STEP_RUN_TYPE } from "../../core/system/definitions/stelis-runs.js";
import {
  killSpawned,
  runCli,
  seedRun,
  spawnCli,
  startRebase,
  startServer,
  stopCli,
  testLog,
  waitForOutput,
  type StartedCli,
  type TestLog,
} from "../../../test/helpers/cli.js";

const fixture = (name: string) =>
  fileURLToPath(new URL(`../../../test/fixtures/${name}`, import.meta.url));

const groupsProject = fixture("groups-project");

const freePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });

async function chat(base: string, content: string): Promise<string[]> {
  const sent = await fetch(`${base}/api/commands?await=1`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      type: "stelis.SendChannelMessage",
      payload: { bot: "echo", content },
    }),
  });
  const outcome = (await sent.json()) as {
    status: string;
    result: { channelId: string };
  };
  expect(outcome.status).toBe("done");
  const input = encodeURIComponent(
    JSON.stringify({ channelId: outcome.result.channelId }),
  );
  let messages: string[] = [];
  await expect
    .poll(
      async () => {
        const read = await fetch(
          `${base}/api/queries/stelis.ReadChannel?input=${input}`,
        );
        const chat = (await read.json()) as {
          messages: { authorId: string; content: string }[];
        };
        messages = chat.messages.map(
          (message) => `${message.authorId}:${message.content}`,
        );
        return messages.length;
      },
      { timeout: 15_000 },
    )
    .toBe(2);
  return messages;
}

describe("integration: stelis start", () => {
  let log!: TestLog;

  const serverEnv = (env: Record<string, string> = {}) => ({
    STELIS_DB: log.file,
    STELIS_PORT: "0",
    ...env,
  });

  const startCli = (env: Record<string, string> = {}): Promise<StartedCli> =>
    startServer(serverEnv(env));

  const splitEnv = (port: number) =>
    serverEnv({ STELIS_PORT: String(port), STELIS_TOKEN: "machine-secret" });

  const tables = (): string[] =>
    log
      .query<{ name: string }>(
        `select name from sqlite_master
         where type = 'table' and name in ('events', 'run_logs')
         order by name`,
      )
      .map((row) => row.name);

  beforeEach(() => {
    log = testLog();
  });

  afterEach(() => {
    killSpawned();
    log.remove();
  });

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
    expect(tables()).toEqual([]);

    const cli = await startCli();
    expect(tables()).toEqual(["events", "run_logs"]);

    const response = await fetch(`http://localhost:${cli.port}/api/health`);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true });

    expect(await stopCli(cli)).toBe(0);
  });

  test("the summary shows the full path of a log file outside the project", async () => {
    const cli = await startCli();

    const [, shown] = await waitForOutput(cli, /event log\s+(\S+)/);
    expect(shown).toBe(log.file);

    expect(await stopCli(cli)).toBe(0);
  });

  test("a second start on the same log file is refused while the first runs", async () => {
    const first = await startCli();

    const second = await runCli(["start"], { env: serverEnv() });
    expect(second.code).not.toBe(0);
    expect(second.output).toContain(
      `Another \`stelis start\`, \`stelis migrate\` or \`stelis copy-log\` has ${log.file} open. Stop it, then start again.`,
    );

    expect(await stopCli(first)).toBe(0);
  });

  test("a Postgres URL without the pg package says to add it", async () => {
    const started = await runCli(["start"], {
      env: serverEnv({
        NODE_OPTIONS: `--import=${fixture("no-pg.mjs")}`,
        STELIS_DB: "postgres://stelis:stelis@127.0.0.1:1/stelis",
      }),
    });

    expect(started.code).not.toBe(0);
    expect(started.output).toContain("needs the `pg` package");
    expect(started.output).toContain("npm install pg");
  });

  test("emits Started on every boot and keeps the log open while a handler cleans up at shutdown", async () => {
    const cwd = fixture("startup-project");
    for (let boot = 1; boot <= 2; boot++) {
      const cli = await startServer(serverEnv(), cwd);
      await waitForOutput(cli, /listener ready/);
      expect(await stopCli(cli)).toBe(0);
      const rows = log.query<{ type: string }>(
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
    const env = splitEnv(await freePort());
    let api = spawnCli(["start", "--api", "local"], {
      cwd: groupsProject,
      env,
    });
    await waitForOutput(
      api,
      /local\s+process managers startNextStage\n\s+handlers StartStage/,
    );
    expect(api.output()).not.toContain("listenForMessages");
    const laptop = spawnCli(["start", "myMac", "--name", "laptop"], {
      cwd: groupsProject,
      env,
    });
    await waitForOutput(laptop, /myMac\s+process managers listenForMessages/);
    expect(laptop.output()).not.toContain("startNextStage");

    expect(await stopCli(api)).toBe(0);
    api = spawnCli(["start", "--api", "local"], { cwd: groupsProject, env });
    await waitForOutput(laptop, /listening for messages/);

    const desktop = spawnCli(["start", "myMac", "--name", "desktop"], {
      cwd: groupsProject,
      env,
    });
    expect(await desktop.exited).not.toBe(0);
    expect(desktop.output()).toContain(
      'Group "myMac" holds process managers and already runs in "laptop".',
    );

    expect(await stopCli(api)).toBe(0);
    expect(await stopCli(laptop)).toBe(0);
  });

  test("the process that runs the group listing the channel handlers hosts the bots", async () => {
    const env = splitEnv(await freePort());
    const api = spawnCli(["start", "--api", "local"], {
      cwd: groupsProject,
      env,
    });
    const [, port] = await waitForOutput(
      api,
      /stelis server\s+http:\/\/localhost:(\d+)/,
    );
    await waitForOutput(api, /local\s+process managers startNextStage/);
    expect(api.output()).not.toMatch(/^bots/m);
    const laptop = spawnCli(["start", "myMac", "--name", "laptop"], {
      cwd: groupsProject,
      env,
    });
    await waitForOutput(laptop, /bots\s+echo/);

    expect(await chat(`http://localhost:${port}`, "ping")).toEqual([
      "user:ping",
      "echo:pong",
    ]);

    expect(await stopCli(api)).toBe(0);
    expect(await stopCli(laptop)).toBe(0);
  });

  test("a machine joins over HTTP and claims a command without opening the log", async () => {
    const port = await freePort();
    const api = spawnCli(["start", "--api", "local"], {
      cwd: groupsProject,
      env: splitEnv(port),
    });
    await waitForOutput(api, /local\s+process managers startNextStage/);
    const laptop = spawnCli(["start", "myMac", "--name", "laptop"], {
      cwd: groupsProject,
      env: {
        ...splitEnv(0),
        STELIS_DB: "/nonexistent/log.db",
        STELIS_API_URL: `http://127.0.0.1:${port}`,
      },
    });
    await waitForOutput(laptop, /bots\s+echo/);

    expect(await chat(`http://localhost:${port}`, "ping")).toEqual([
      "user:ping",
      "echo:pong",
    ]);
    const rows = log.query<{ machine: string }>(
      `select json_extract(payload, '$.machine') as machine from events
       where type = 'stelis.CommandClaimed'`,
    );
    expect(rows.map((row) => row.machine)).toContain("laptop");

    expect(await stopCli(api)).toBe(0);
    expect(await stopCli(laptop)).toBe(0);
  });

  test("a machine needs the token and an API it can reach", async () => {
    const noToken = spawnCli(["start", "myMac"], {
      cwd: groupsProject,
      env: { ...splitEnv(0), STELIS_TOKEN: "" },
    });
    expect(await noToken.exited).not.toBe(0);
    expect(noToken.output()).toMatch(
      /STELIS_API_URL.*STELIS_TOKEN, which is not set/,
    );

    const noApi = spawnCli(["start", "myMac"], {
      cwd: groupsProject,
      env: { ...splitEnv(0), STELIS_API_URL: "http://127.0.0.1:1" },
    });
    expect(await noApi.exited).not.toBe(0);
    expect(noApi.output()).toContain(
      "Cannot reach the API at http://127.0.0.1:1/api",
    );
  });

  test("registers Stelis's own events alongside the project's", async () => {
    const cli = await startCli();
    const runId = await startRebase(cli.port);

    const succeeded = await fetch(
      `http://localhost:${cli.port}/api/runs/${runId}/success`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ data: { sha: "abc123" } }),
      },
    );
    expect(succeeded.status).toBe(200);

    await stopCli(cli);
  });

  test("a restart reuses the schema and fails the step the last process left running", async () => {
    const runId = await seedRun(log.events(), STEP_RUN_TYPE, {
      commandId: "cmd-1",
      handler: "Rebase",
      command: "sleep 600",
    });

    const first = await startCli();
    await stopCli(first);

    const second = await startCli();
    const rows = log.query<{ type: string }>(
      `select type from events where type != 'stelis.Started' order by global_position`,
    );
    expect(rows.map((row) => row.type)).toEqual([
      "stelis.RunStarted",
      "stelis.RunFailed",
    ]);
    const response = await fetch(
      `http://localhost:${second.port}/api/runs/${runId}`,
    );
    expect(
      ((await response.json()) as { run: { status: string } }).run.status,
    ).toBe("failed");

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
      await log.runLogs().append("t-1", RECORDED);

      const run = await logs(["t-1"], cli);
      expect(run.code).toBe(0);
      expect(run.output).toBe(RECORDED.join(""));

      await stopCli(cli);
    });

    test("--plain strips them, for a pipe or a file", async () => {
      const cli = await startCli();
      await log.runLogs().append("t-1", RECORDED);

      const run = await logs(["t-1", "--plain"], cli);
      expect(run.output).toBe("$ claude\nrebased and pushed\n");

      await stopCli(cli);
    });

    test("says so, without failing, when nothing was recorded for the run", async () => {
      const cli = await startCli();

      const run = await logs(["t-nothing"], cli);
      expect(run.code).toBe(0);
      expect(run.output).toContain(
        'No run output recorded for run "t-nothing"',
      );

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
});

describe("integration: stelis start on Postgres", () => {
  afterEach(() => {
    killSpawned();
  });

  test("an unreachable Postgres URL is named, without its password, and exits non-zero", async () => {
    const cli = spawnCli(["start"], {
      env: {
        STELIS_DB: "postgres://stelis:stelis@127.0.0.1:1/stelis",
        STELIS_PORT: "0",
      },
    });
    const code = await cli.exited;

    expect(code).not.toBe(0);
    expect(cli.output()).toContain(
      "Cannot connect to Postgres at postgres://stelis:***@127.0.0.1:1/stelis.",
    );
    expect(cli.output()).toContain(
      "Start it, or drop `db` from `api: local(...)` to keep the log in a SQLite file in the project.",
    );
    expect(cli.output()).not.toContain("stelis:stelis@");
  });
});
