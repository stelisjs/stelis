import { mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
} from "vite-plus/test";
import {
  killSpawned,
  runCli,
  startRebase,
  startServer,
  testLog,
  type StartedCli,
  type TestLog,
} from "../../../test/helpers/cli.js";

let sqlite!: TestLog;
let neutralDir!: string;
let server: StartedCli | undefined;

function serverEnv(): Record<string, string> {
  return { STELIS_URL: `http://localhost:${server!.port}` };
}

async function stelis(args: string[], env: Record<string, string> = {}) {
  return await runCli(args, {
    cwd: neutralDir,
    env: { ...serverEnv(), ...env },
  });
}

async function startWithServer(): Promise<StartedCli> {
  server = await startServer({ STELIS_DB: sqlite.file, STELIS_PORT: "0" });
  return server;
}

async function rebaseStep(): Promise<string> {
  return await startRebase(server!.port);
}

function eventTypes(): string[] {
  return sqlite
    .query<{ type: string }>("select type from events order by global_position")
    .map((row) => row.type);
}

function runEventTypes(runId: string): string[] {
  return sqlite
    .query<{ type: string }>(
      `select type from events
       where metadata ->> 'runId' = ? and type != 'stelis.StepExited'
       order by global_position`,
      [runId],
    )
    .map((row) => row.type);
}

beforeAll(async () => {
  neutralDir = await mkdtemp(join(tmpdir(), "stelis-completion-"));
});

beforeEach(() => {
  sqlite = testLog();
});

afterEach(async () => {
  server = undefined;
  killSpawned();
  sqlite.remove();
});

describe("integration: stelis success / stelis fail", () => {
  test("rejects data the run type's schema refuses, and takes the corrected retry", async () => {
    await startWithServer();
    const runId = await rebaseStep();

    const rejected = await stelis([
      "fail",
      "--run",
      runId,
      "--data",
      `{"exitCode": "two"}`,
    ]);
    expect(rejected.code).not.toBe(0);
    expect(rejected.output).toContain("exitCode");

    const succeeded = await stelis([
      "success",
      "--run",
      runId,
      "--data",
      `{"sha": "abc123"}`,
    ]);
    expect(succeeded.code).toBe(0);
    expect(succeeded.output).toContain(`${runId} succeeded`);

    expect(runEventTypes(runId)).toEqual([
      "stelis.RunStarted",
      "stelis.RunCompletionRejected",
      "stelis.RunSucceeded",
    ]);
  });

  test("reports --data that is not JSON, without touching the run", async () => {
    await startWithServer();
    const runId = await rebaseStep();
    const before = eventTypes().length;

    const mangled = await stelis([
      "success",
      "--run",
      runId,
      "--data",
      "{sha: abc123}",
    ]);

    expect(mangled.code).not.toBe(0);
    expect(mangled.output).toContain("not valid JSON");
    expect(eventTypes().length).toBe(before);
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
    expect(runEventTypes(runId)).toEqual([
      "stelis.RunStarted",
      "stelis.RunFailed",
    ]);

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
