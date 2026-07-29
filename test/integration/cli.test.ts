// `orchid start` end to end: the built binary, a fixture project, a real
// Postgres. Everything here goes through a spawned process, because the boot
// sequence, the printout and the signal handling are the thing under test.

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { Pool } from "pg";
import { uuidv7 } from "uuidv7";
import { EventLog } from "../../src/event-log.js";
import { EventStore } from "../../src/event-store.js";
import { buildEventRegistry } from "../../src/event.js";
import { systemEvents, TaskDispatched } from "../../src/system/index.js";

const adminUrl =
  process.env.DATABASE_URL ?? "postgres://orchid:orchid@localhost:5432/orchid";

// Every other integration suite isolates in a generated schema, but the CLI has
// no schema option: it boots against `public`. So this suite isolates a level up
// — a database of its own, created and dropped around the run — rather than
// dropping tables in whatever database the developer also runs `orchid start`
// against. The pid keeps two concurrent runs apart.
const testDb = `orchid_cli_test_${process.pid}`;
const testUrl = Object.assign(new URL(adminUrl), { pathname: `/${testDb}` }).href;

let pool!: Pool;

async function withAdmin(sql: string): Promise<void> {
  const admin = new Pool({ connectionString: adminUrl });
  try {
    await admin.query(sql);
  } finally {
    await admin.end();
  }
}

const cliPath = fileURLToPath(new URL("../../dist/cli/index.js", import.meta.url));
const projectDir = fileURLToPath(new URL("../fixtures/cli-project", import.meta.url));

// A boot has a schema to create and a log to replay; a signal has actors and
// sockets to unwind. Generous enough not to flake, short enough to fail fast.
const BOOT_TIMEOUT_MS = 20_000;
const EXIT_TIMEOUT_MS = 10_000;

interface StartedCli {
  child: ChildProcessWithoutNullStreams;
  port: number;
  output(): string;
  exited: Promise<number | null>;
}

const running: ChildProcessWithoutNullStreams[] = [];

function spawnCli(env: Record<string, string> = {}) {
  const child = spawn(process.execPath, [cliPath, "start"], {
    cwd: projectDir,
    env: { ...process.env, DATABASE_URL: testUrl, ORCHID_PORT: "0", ...env },
  }) as ChildProcessWithoutNullStreams;
  running.push(child);

  let output = "";
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => (output += chunk));
  child.stderr.on("data", (chunk: string) => (output += chunk));

  const exited = new Promise<number | null>((resolve) => {
    child.on("exit", (code) => resolve(code));
  });

  return { child, exited, output: () => output };
}

// Resolves once the summary names the port the server actually bound. Rejects
// with whatever the process printed if it dies first, so a failed boot shows its
// own error rather than a timeout.
async function startCli(env: Record<string, string> = {}): Promise<StartedCli> {
  const cli = spawnCli(env);
  const match = await waitForOutput(cli, /orchid server\s+http:\/\/localhost:(\d+)/);
  return { ...cli, port: Number(match[1]) };
}

async function waitForOutput(
  cli: { child: ChildProcessWithoutNullStreams; output(): string; exited: Promise<number | null> },
  pattern: RegExp,
): Promise<RegExpMatchArray> {
  const deadline = Date.now() + BOOT_TIMEOUT_MS;
  let exitCode: number | null | undefined;
  void cli.exited.then((code) => (exitCode = code));

  while (Date.now() < deadline) {
    const match = cli.output().match(pattern);
    if (match) return match;
    if (exitCode !== undefined) {
      throw new Error(`orchid exited with ${exitCode} before matching ${pattern}:\n${cli.output()}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out waiting for ${pattern}. Output so far:\n${cli.output()}`);
}

// Appends a `TaskDispatched` straight to the log, the way a pipeline's dispatch
// would have before the process was last stopped: the task is pending, and only
// the fold at boot can know it.
async function seedPendingTask(input: Record<string, unknown>): Promise<string> {
  const store = new EventStore(pool);
  await store.ensureSchema();
  const log = new EventLog({ store, registry: buildEventRegistry(systemEvents) });
  const taskId = uuidv7();
  await log.append(TaskDispatched.create({ taskId, taskType: "rebase", input }), {
    origin: "test",
    taskId,
  });
  return taskId;
}

async function stopCli(cli: StartedCli, signal: NodeJS.Signals = "SIGINT") {
  cli.child.kill(signal);
  return await Promise.race([
    cli.exited,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`orchid did not exit within ${EXIT_TIMEOUT_MS}ms`)), EXIT_TIMEOUT_MS),
    ),
  ]);
}

beforeAll(async () => {
  await withAdmin(`drop database if exists "${testDb}"`);
  await withAdmin(`create database "${testDb}"`);
  pool = new Pool({ connectionString: testUrl });
});

beforeEach(async () => {
  await pool.query(`drop table if exists "public"."events"`);
});

afterEach(async () => {
  for (const child of running.splice(0)) child.kill("SIGKILL");
  await pool.query(`drop table if exists "public"."events"`);
});

afterAll(async () => {
  await pool.end();
  // `force` because Postgres refuses to drop a database anything is still
  // connected to, and a killed `orchid start` may not have closed its pool yet.
  await withAdmin(`drop database if exists "${testDb}" with (force)`);
});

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
    const taskId = await seedPendingTask({ repo: "overleaf/web", branch: "feat-x" });

    const cli = await startCli();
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
  // project event the way `systemEvents` keys `orchid.TaskSucceeded`.
  test("registers Orchid's own events alongside the project's", async () => {
    const taskId = await seedPendingTask({ repo: "overleaf/web", branch: "feat-x" });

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
    const taskId = await seedPendingTask({ repo: "overleaf/web", branch: "feat-x" });

    const first = await startCli();
    await stopCli(first);

    const second = await startCli();
    expect(second.output()).toContain("pending tasks: 1");
    expect(second.output()).toContain(taskId);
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
    const cli = spawnCli({ DATABASE_URL: "postgres://orchid:orchid@127.0.0.1:1/orchid" });
    const code = await cli.exited;

    expect(code).not.toBe(0);
    expect(cli.output()).toContain("docker compose up -d");
    // The password must not travel into a terminal along with it.
    expect(cli.output()).not.toContain("orchid:orchid@");
  });
});
