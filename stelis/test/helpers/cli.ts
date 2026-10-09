// The built `stelis` binary, run the way a user runs it: a spawned process, its
// output, and its exit code. Shared by the CLI integration suites.

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { uuidv7 } from "uuidv7";
import { EventLog } from "../../src/event-store/event-log.js";
import { EventStore } from "../../src/event-store/event-store.js";
import { buildEventRegistry } from "../../src/event-store/event.js";
import { RunStarted, stelisEvents } from "../../src/stelisEvents.js";

export const adminUrl =
  process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis";

export const cliPath = fileURLToPath(new URL("../../dist/cli/index.js", import.meta.url));
export const projectDir = fileURLToPath(new URL("../fixtures/cli-project", import.meta.url));

// A boot has a schema to create and a log to replay; a signal has actors and
// sockets to unwind. Generous enough not to flake, short enough to fail fast.
const BOOT_TIMEOUT_MS = 20_000;
const EXIT_TIMEOUT_MS = 10_000;

/**
 * A database of this suite's own. Every other integration suite isolates in a
 * generated schema, but the CLI has no schema option: it boots against `public`.
 * So a CLI suite isolates a level up rather than dropping tables in whatever
 * database the developer also runs `stelis start` against. The pid keeps two
 * concurrent runs apart.
 */
export function testDatabase(name: string): { name: string; url: string } {
  const database = `stelis_${name}_${process.pid}`;
  return {
    name: database,
    url: Object.assign(new URL(adminUrl), { pathname: `/${database}` }).href,
  };
}

export async function withAdmin(sql: string): Promise<void> {
  const admin = new Pool({ connectionString: adminUrl });
  try {
    await admin.query(sql);
  } finally {
    await admin.end();
  }
}

export interface SpawnedCli {
  child: ChildProcessWithoutNullStreams;
  // stdout and stderr interleaved, as a terminal would show them.
  output(): string;
  exited: Promise<number | null>;
}

export interface StartedCli extends SpawnedCli {
  port: number;
}

export interface SpawnOptions {
  cwd?: string;
  env?: Record<string, string>;
}

const running: ChildProcessWithoutNullStreams[] = [];

export function spawnCli(args: string[], options: SpawnOptions = {}): SpawnedCli {
  return spawnProcess(process.execPath, [cliPath, ...args], {
    cwd: options.cwd ?? projectDir,
    env: options.env,
  });
}

// Any command, captured the way a CLI run is: `pnpm`, `git`, or the `stelis`
// binary out of an installed package rather than this repo's `dist`.
export function spawnProcess(
  command: string,
  args: string[],
  options: SpawnOptions & { cwd: string },
): SpawnedCli {
  const child = spawn(command, args, {
    cwd: options.cwd,
    env: { ...process.env, ...options.env },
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

// Kills whatever a test left running. For `afterEach`.
export function killSpawned(): void {
  for (const child of running.splice(0)) child.kill("SIGKILL");
}

// Resolves once the summary names the port the server actually bound.
export async function startServer(
  env: Record<string, string>,
  cwd = projectDir,
): Promise<StartedCli> {
  const cli = spawnCli(["start"], { cwd, env });
  const match = await waitForOutput(cli, /stelis server\s+http:\/\/localhost:(\d+)/);
  return { ...cli, port: Number(match[1]) };
}

// Rejects with whatever the process printed if it dies first, so a failed boot
// shows its own error rather than a timeout.
export async function waitForOutput(cli: SpawnedCli, pattern: RegExp): Promise<RegExpMatchArray> {
  const deadline = Date.now() + BOOT_TIMEOUT_MS;
  let exitCode: number | null | undefined;
  void cli.exited.then((code) => (exitCode = code));

  while (Date.now() < deadline) {
    const match = cli.output().match(pattern);
    if (match) return match;
    if (exitCode !== undefined) {
      throw new Error(
        `stelis exited with ${exitCode} before matching ${pattern}:\n${cli.output()}`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out waiting for ${pattern}. Output so far:\n${cli.output()}`);
}

export async function stopCli(
  cli: SpawnedCli,
  signal: NodeJS.Signals = "SIGINT",
): Promise<number | null> {
  cli.child.kill(signal);
  return await Promise.race([
    cli.exited,
    new Promise<never>((_, reject) =>
      setTimeout(
        () => reject(new Error(`stelis did not exit within ${EXIT_TIMEOUT_MS}ms`)),
        EXIT_TIMEOUT_MS,
      ),
    ),
  ]);
}

export interface CliRun {
  code: number | null;
  output: string;
}

// One `stelis` command, run to completion.
export async function runCli(args: string[], options: SpawnOptions = {}): Promise<CliRun> {
  const cli = spawnCli(args, options);
  return { code: await cli.exited, output: cli.output() };
}

// One command of any kind, run to completion.
export async function runProcess(
  command: string,
  args: string[],
  options: SpawnOptions & { cwd: string },
): Promise<CliRun> {
  const spawned = spawnProcess(command, args, options);
  return { code: await spawned.exited, output: spawned.output() };
}

/**
 * Appends a `RunStarted` straight to the log, the way a host records a run
 * before spawning it: a run the last process left running, which the next
 * boot's sweep fails.
 */
export async function seedRun(
  pool: Pool,
  taskType: string,
  input: Record<string, unknown>,
  workflowId?: string,
): Promise<string> {
  const store = new EventStore(pool);
  await store.ensureSchema();
  const log = new EventLog({ store, registry: buildEventRegistry(stelisEvents) });
  const taskId = uuidv7();
  await log.append(RunStarted.create({ taskId, taskType, input }), {
    origin: "test",
    taskId,
    workflowId,
  });
  return taskId;
}

// Sends the cli-project's `Rebase` and resolves with the id of the step it
// starts, once that step is running.
export async function startRebase(port: number): Promise<string> {
  const base = `http://localhost:${port}`;
  const sent = await fetch(`${base}/api/commands`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ type: "Rebase", payload: { repo: "web", branch: "feature-x" } }),
  });
  if (!sent.ok) throw new Error(`Rebase was refused: ${await sent.text()}`);
  const deadline = Date.now() + BOOT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const response = await fetch(`${base}/api/tasks`);
    const { tasks } = (await response.json()) as { tasks: { taskId: string; status: string }[] };
    const running = tasks.find((task) => task.status === "running");
    if (running !== undefined) return running.taskId;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("The Rebase step never started.");
}
