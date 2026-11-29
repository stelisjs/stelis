import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "vite-plus/test";
import {
  BOT_SESSION_RUN_TYPE,
  STEP_RUN_TYPE,
} from "../../core/system/definitions/stelis-runs.js";
import {
  killSpawned,
  runCli,
  seedRun,
  startServer,
  testLog,
  type StartedCli,
  type TestLog,
} from "../../../test/helpers/cli.js";

let sqlite!: TestLog;
let neutralDir!: string;
let server: StartedCli | undefined;

async function stelis(args: string[]) {
  return await runCli(args, {
    cwd: neutralDir,
    env: { STELIS_URL: `http://localhost:${server!.port}` },
  });
}

async function startWithServer(): Promise<StartedCli> {
  server = await startServer({ STELIS_DB: sqlite.file, STELIS_PORT: "0" });
  return server;
}

beforeAll(async () => {
  neutralDir = await mkdtemp(join(tmpdir(), "stelis-neutral-"));
});

beforeEach(() => {
  sqlite = testLog();
});

afterEach(async () => {
  server = undefined;
  killSpawned();
  sqlite.remove();
});

describe("integration: stelis runs", () => {
  test("lists every run, and narrows on --type", async () => {
    const stepId = await seedRun(sqlite.events(), STEP_RUN_TYPE, {
      commandId: "cmd-1",
      handler: "Rebase",
      command: "git rebase main",
    });
    const sessionId = await seedRun(sqlite.events(), BOT_SESSION_RUN_TYPE, {
      bot: "helper",
      channelId: "c-1",
      command: "claude",
    });
    await startWithServer();

    const all = await stelis(["runs"]);
    expect(all.code).toBe(0);
    expect(all.output).toContain("RUN");
    expect(all.output).toMatch(
      new RegExp(
        `${stepId}\\s+${STEP_RUN_TYPE}\\s+failed\\s+\\{ commandId: "cmd-1", handler: "Rebase", command: "git rebase main" \\}`,
      ),
    );
    expect(all.output).toContain(sessionId);

    const byType = await stelis(["runs", "--type", BOT_SESSION_RUN_TYPE]);
    expect(byType.code).toBe(0);
    expect(byType.output).toContain(sessionId);
    expect(byType.output).not.toContain(stepId);

    const noMatch = await stelis(["runs", "--type", "nothing"]);
    expect(noMatch.code).toBe(0);
    expect(noMatch.output).toContain("no runs match");
  });

  test("a restart fails every run the last process left running", async () => {
    const stepId = await seedRun(sqlite.events(), STEP_RUN_TYPE, {
      commandId: "cmd-1",
      handler: "Rebase",
      command: "sleep 600",
    });
    const sessionId = await seedRun(sqlite.events(), BOT_SESSION_RUN_TYPE, {
      bot: "helper",
      channelId: "c-1",
      command: "claude",
    });
    await startWithServer();

    const listed = await stelis(["runs"]);
    expect(listed.output).toMatch(new RegExp(`${stepId}\\s+\\S+\\s+failed`));
    expect(listed.output).toMatch(new RegExp(`${sessionId}\\s+\\S+\\s+failed`));
    expect(listed.output).not.toContain("running");
  });

  test("takes no field filters and one run id at most", async () => {
    await startWithServer();

    const filtered = await stelis(["runs", "--repo", "web"]);
    expect(filtered.code).not.toBe(0);
    expect(filtered.output).toContain("unknown option '--repo'");

    const unknown = await stelis(["runs", "some-run-id"]);
    expect(unknown.code).not.toBe(0);

    const twoIds = await stelis(["runs", "a", "b"]);
    expect(twoIds.code).not.toBe(0);
  });
});
