import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { uuidv7 } from "uuidv7";
import { EventLog } from "../../src/core/eventsourcing/services/event-log.js";
import type {
  SqlValue,
  SqliteDriver,
} from "../../src/adapters/sqlite/driver.js";
import { SqliteEventStore } from "../../src/adapters/sqlite/event-store.js";
import { openLogFile } from "../../src/adapters/sqlite/log-file.js";
import { SqliteRunLogStore } from "../../src/adapters/sqlite/run-log-store.js";
import type { EventLogStore } from "../../src/core/eventsourcing/ports/event-log-store.js";
import { buildEventRegistry } from "../../src/core/eventsourcing/definitions/event.js";
import { ListRuns } from "../../src/core/system/commands/stelis-commands.js";
import {
  RunStarted,
  stelisEvents,
} from "../../src/core/system/events/stelis-events.js";

export const adminUrl =
  process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis";

export const cliPath = fileURLToPath(
  new URL("../../dist/cli/index.js", import.meta.url),
);
export const projectDir = fileURLToPath(
  new URL("../fixtures/cli-project", import.meta.url),
);

const BOOT_TIMEOUT_MS = 20_000;
const EXIT_TIMEOUT_MS = 10_000;

export function testDatabase(name: string): { name: string; url: string } {
  const database = `stelis_${name}_${process.pid}`;
  return {
    name: database,
    url: Object.assign(new URL(adminUrl), { pathname: `/${database}` }).href,
  };
}

export interface TestLog {
  file: string;
  query<T extends object>(sql: string, params?: readonly SqlValue[]): T[];
  events(): SqliteEventStore;
  runLogs(): SqliteRunLogStore;
  remove(): void;
}

export function testLog(): TestLog {
  const dir = mkdtempSync(join(tmpdir(), "stelis-log-"));
  const file = join(dir, "log.db");
  let driver: SqliteDriver | undefined;
  const open = () => (driver ??= openLogFile(file));
  return {
    file,
    query: (sql, params) => open().query(sql, params),
    events: () => {
      const store = new SqliteEventStore(open());
      store.ensureSchema();
      return store;
    },
    runLogs: () => {
      const store = new SqliteRunLogStore(open());
      store.ensureSchema();
      return store;
    },
    remove: () => {
      driver?.close();
      driver = undefined;
      rmSync(dir, { recursive: true, force: true });
    },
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

export function spawnCli(
  args: string[],
  options: SpawnOptions = {},
): SpawnedCli {
  return spawnProcess(process.execPath, [cliPath, ...args], {
    cwd: options.cwd ?? projectDir,
    env: options.env,
  });
}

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

export function killSpawned(): void {
  for (const child of running.splice(0)) {
    child.kill("SIGKILL");
  }
}

export async function startServer(
  env: Record<string, string>,
  cwd = projectDir,
): Promise<StartedCli> {
  const cli = spawnCli(["start"], { cwd, env });
  const match = await waitForOutput(
    cli,
    /stelis server\s+http:\/\/localhost:(\d+)/,
  );
  return { ...cli, port: Number(match[1]) };
}

export async function waitForOutput(
  cli: SpawnedCli,
  pattern: RegExp,
): Promise<RegExpMatchArray> {
  const deadline = Date.now() + BOOT_TIMEOUT_MS;
  let exitCode: number | null | undefined;
  void cli.exited.then((code) => (exitCode = code));

  while (Date.now() < deadline) {
    const match = cli.output().match(pattern);
    if (match) {
      return match;
    }
    if (exitCode !== undefined) {
      throw new Error(
        `stelis exited with ${exitCode} before matching ${pattern}:\n${cli.output()}`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(
    `Timed out waiting for ${pattern}. Output so far:\n${cli.output()}`,
  );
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
        () =>
          reject(new Error(`stelis did not exit within ${EXIT_TIMEOUT_MS}ms`)),
        EXIT_TIMEOUT_MS,
      ),
    ),
  ]);
}

export interface CliRun {
  code: number | null;
  output: string;
}

export async function runCli(
  args: string[],
  options: SpawnOptions = {},
): Promise<CliRun> {
  const cli = spawnCli(args, options);
  return { code: await cli.exited, output: cli.output() };
}

export async function runProcess(
  command: string,
  args: string[],
  options: SpawnOptions & { cwd: string },
): Promise<CliRun> {
  const spawned = spawnProcess(command, args, options);
  return { code: await spawned.exited, output: spawned.output() };
}

export async function seedRun(
  store: EventLogStore,
  runType: string,
  tags: Record<string, unknown>,
): Promise<string> {
  const log = new EventLog({
    store,
    registry: buildEventRegistry(stelisEvents),
  });
  const runId = uuidv7();
  await log.append(RunStarted.create({ runId, runType, tags }), {
    origin: "test",
    runId,
  });
  return runId;
}

export async function startRebase(port: number): Promise<string> {
  const base = `http://localhost:${port}`;
  const sent = await fetch(`${base}/api/commands`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      type: "Rebase",
      payload: { repo: "web", branch: "feature-x" },
    }),
  });
  if (!sent.ok) {
    throw new Error(`Rebase was refused: ${await sent.text()}`);
  }
  const deadline = Date.now() + BOOT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const response = await fetch(`${base}/api/queries/${ListRuns.name}`);
    const { runs } = (await response.json()) as {
      runs: { runId: string; status: string }[];
    };
    const running = runs.find((run) => run.status === "running");
    if (running !== undefined) {
      return running.runId;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("The Rebase step never started.");
}
