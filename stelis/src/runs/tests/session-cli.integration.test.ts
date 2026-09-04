// Task sessions under a real `stelis start`: the whole chain from a pending task
// to a claimed one worked by a PTY the host spawned, and what shutdown leaves
// behind. The fixture's command is `stelis claim` in front of an agent, which is
// what holds the contract between the host and the CLI it runs.

import { mkdtemp, readFile, writeFile, chmod } from "node:fs/promises";
import { once } from "node:events";
import { delimiter, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { Pool } from "pg";
import WebSocket from "ws";
import { EventLog } from "../../event-store/event-log.js";
import { EventStore } from "../../event-store/event-store.js";
import { buildEventRegistry, type Envelope } from "../../event-store/event.js";
import { TaskLogStore } from "../../logs/task-log-store.js";
import { stelisEvents } from "../../stelisEvents.js";
import { TaskBoard, type TaskState } from "../../tasks/task-board.js";
import {
  cliPath,
  killSpawned,
  seedPendingTask,
  startServer,
  stopCli,
  testDatabase,
  withAdmin,
  type StartedCli,
} from "../../../test/helpers/cli.js";
import { sessionOrigin } from "../session-host.js";

const { name: testDb, url: testUrl } = testDatabase("session_cli_test");

const projectDir = fileURLToPath(
  new URL("../../../test/fixtures/session-cli-project", import.meta.url),
);
const stubDir = fileURLToPath(new URL("../../../test/fixtures/claude-stub", import.meta.url));

let pool!: Pool;
// A PATH holding this repo's built `stelis` and the `claude` stub, so the
// fixture's session command resolves to both without an install.
let binDir!: string;
let server: StartedCli | undefined;

beforeAll(async () => {
  await withAdmin(`create database ${testDb}`);
  pool = new Pool({ connectionString: testUrl });
  binDir = await mkdtemp(join(tmpdir(), "stelis-session-bin-"));
  const shim = join(binDir, "stelis");
  await writeFile(shim, `#!/bin/sh\nexec ${process.execPath} ${cliPath} "$@"\n`);
  await chmod(shim, 0o755);
});

afterAll(async () => {
  await pool?.end();
  await withAdmin(`drop database if exists ${testDb} with (force)`);
});

beforeEach(async () => {
  await pool.query("drop schema public cascade; create schema public");
});

afterEach(async () => {
  if (server !== undefined) await stopCli(server).catch(() => {});
  server = undefined;
  killSpawned();
});

interface StubFiles {
  argv: string;
  pid: string;
}

async function startWithSessions(stub: StubFiles, sleepSeconds = "600"): Promise<StartedCli> {
  server = await startServer(
    {
      DATABASE_URL: testUrl,
      STELIS_PORT: "0",
      PATH: `${binDir}${delimiter}${stubDir}${delimiter}${process.env.PATH}`,
      CLAUDE_STUB_ARGV: stub.argv,
      CLAUDE_STUB_PID: stub.pid,
      CLAUDE_STUB_SLEEP: sleepSeconds,
    },
    projectDir,
  );
  return server;
}

async function stubFiles(): Promise<StubFiles> {
  const dir = await mkdtemp(join(tmpdir(), "stelis-session-stub-"));
  return { argv: join(dir, "argv"), pid: join(dir, "pid") };
}

// The board as a fresh process would fold it, the only way to read task state
// once the server that held it is gone.
async function foldedTask(taskId: string): Promise<TaskState | undefined> {
  const log = new EventLog({
    store: new EventStore(pool),
    registry: buildEventRegistry(stelisEvents),
  });
  const board = new TaskBoard({ log });
  await board.start();
  board.stop();
  return board.get(taskId);
}

interface SessionHealth {
  taskId: string;
  status: string;
  exitCode?: number;
}

async function sessions(): Promise<SessionHealth[]> {
  const response = await fetch(`http://localhost:${server!.port}/api/sessions`);
  return ((await response.json()) as { sessions: SessionHealth[] }).sessions;
}

async function tasks(): Promise<TaskState[]> {
  const response = await fetch(`http://localhost:${server!.port}/api/tasks`);
  return ((await response.json()) as { tasks: TaskState[] }).tasks;
}

interface PipelineInstance {
  name: string;
  status: string;
  stateValue?: unknown;
}

// Machine state lives in the router's memory, so this is the only way to read it.
async function pipelines(): Promise<PipelineInstance[]> {
  const response = await fetch(`http://localhost:${server!.port}/api/pipelines`);
  return ((await response.json()) as { pipelines: PipelineInstance[] }).pipelines;
}

// A trigger command, sent the way anything outside the process sends one.
async function send(pending: { type: string; payload: unknown }): Promise<Envelope> {
  const response = await fetch(`http://localhost:${server!.port}/api/commands`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(pending),
  });
  if (!response.ok) throw new Error(`send failed: ${response.status} ${await response.text()}`);
  return (await response.json()) as Envelope;
}

// An outcome reported the way anything outside the process reports one.
async function succeed(taskId: string, data: Record<string, unknown>): Promise<void> {
  const response = await fetch(
    `http://localhost:${server!.port}/api/tasks/${encodeURIComponent(taskId)}/success`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ data }),
    },
  );
  if (!response.ok) throw new Error(`success failed: ${response.status} ${await response.text()}`);
}

// Everything a session has written, read the way the dashboard reads it: the
// scrollback a terminal socket replays on attach.
async function scrollback(taskId: string): Promise<string> {
  const socket = new WebSocket(
    `ws://localhost:${server!.port}/api/sessions/${encodeURIComponent(taskId)}/terminal`,
    { origin: `http://localhost:${server!.port}` },
  );
  let received = "";
  socket.on("message", (raw) => (received += String(raw)));
  await once(socket, "open");
  // Nothing announces the end of the replay, so it is read as what has arrived
  // once a poll adds nothing; the session is already gone, so nothing follows.
  let previous = "";
  do {
    previous = received;
    await new Promise((resolve) => setTimeout(resolve, 100));
  } while (received !== previous);
  socket.close();
  return received;
}

// The claim lands before the session binary is spawned, so a test reading what
// the stub recorded has to wait for it.
async function recorded(path: string): Promise<string> {
  let contents = "";
  await until(async () => {
    contents = await readFile(path, "utf8").catch(() => "");
    return contents.trim() !== "";
  });
  return contents;
}

const until = async (done: () => Promise<boolean>): Promise<void> => {
  const deadline = Date.now() + 20_000;
  while (!(await done())) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe("integration: config.sessionConfig", () => {
  test("a dispatched eligible task gets a session, claimed under session:<id>", async () => {
    const taskId = await seedPendingTask(pool, "chore", { prompt: "Tidy the imports." });
    const stub = await stubFiles();
    await startWithSessions(stub);

    await until(async () => (await sessions()).some((s) => s.status === "running"));
    expect(await sessions()).toEqual([
      expect.objectContaining({ taskId, taskType: "chore", status: "running" }),
    ]);

    // The claim the session made carries the origin the host injected, which is
    // what links the task to this terminal.
    await until(async () => (await tasks())[0]?.status === "running");
    expect((await tasks())[0]).toMatchObject({
      taskId,
      status: "running",
      claimedBy: sessionOrigin(taskId),
    });

    // And the session is a real `claude` on the task's generated prompt.
    const argv = await recorded(stub.argv);
    expect(argv).toContain("Tidy the imports.");
    expect(argv).toContain(`stelis success --task ${taskId}`);
  });

  test("a task type no entry names is left alone", async () => {
    const groomed = await seedPendingTask(pool, "groom", { prompt: "Groom the backlog." });
    const chore = await seedPendingTask(pool, "chore", { prompt: "Tidy the imports." });
    const stub = await stubFiles();
    await startWithSessions(stub);

    await until(async () => (await sessions()).some((s) => s.taskId === chore));
    expect((await sessions()).map((s) => s.taskId)).toEqual([chore]);
    expect((await tasks()).find((t) => t.taskId === groomed)!.status).toBe("pending");
  });

  // An interactive agent does not exit when it reports: it goes back to its
  // prompt. The session it is in has nothing left to do, so the host closes it,
  // and the terminal it wrote stays readable afterwards.
  test("a session whose task is reported is closed, and its terminal is kept", async () => {
    const taskId = await seedPendingTask(pool, "chore", { prompt: "Tidy the imports." });
    const stub = await stubFiles();
    await startWithSessions(stub);

    await until(async () => (await tasks())[0]?.status === "running");
    const sessionPid = Number((await recorded(stub.pid)).trim());
    expect(alive(sessionPid)).toBe(true);

    await succeed(taskId, { summary: "Imports tidied." });

    await until(async () => (await sessions())[0]?.status === "exited");
    expect(alive(sessionPid)).toBe(false);
    // The outcome stands: closing the session that reported it is not a failure
    // of the task, and nothing overwrites what it already reported.
    expect(await sessions()).toEqual([expect.objectContaining({ taskId, status: "exited" })]);
    expect((await tasks())[0]).toMatchObject({ status: "succeeded" });
    // The corpse, still attachable: what it claimed, and the prompt it worked.
    const written = await scrollback(taskId);
    expect(written).toContain(`claimed ${taskId}`);
    expect(written).toContain("Tidy the imports.");
  });

  // A session taken down mid-work strands the task it claimed, so the host is what
  // gives the claim back: the work is unfinished, not failed.
  test("shutdown leaves no surviving session child, and the task released rather than claimed", async () => {
    const taskId = await seedPendingTask(pool, "chore", { prompt: "Tidy the imports." });
    const stub = await stubFiles();
    const cli = await startWithSessions(stub);

    await until(async () => (await tasks())[0]?.status === "running");
    const sessionPid = Number((await recorded(stub.pid)).trim());
    expect(alive(sessionPid)).toBe(true);

    expect(await stopCli(cli)).toBe(0);
    server = undefined;

    // Nothing of the session survives the process that hosted it.
    const deadline = Date.now() + 10_000;
    while (alive(sessionPid) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect(alive(sessionPid)).toBe(false);

    // Pending again rather than left `running`: claimable by the next boot or a
    // human, with the release on the log saying why it came back.
    const task = await foldedTask(taskId);
    expect(task!.status).toBe("pending");
    expect(task!.claimedBy).toBeUndefined();
    expect(await taskEvents(taskId)).toContain("stelis.TaskReleased");
  });

  // The terminal is memory; `task_logs` is not.
  test("a session's output is recorded, and outlives the process that hosted it", async () => {
    const taskId = await seedPendingTask(pool, "chore", { prompt: "Tidy the imports." });
    const stub = await stubFiles();
    const cli = await startWithSessions(stub);

    await until(async () => (await tasks())[0]?.status === "running");
    // What the session itself printed, not the echo of its command line. Awaited,
    // because the recorder buffers before it writes.
    await until(async () => (await taskLog(taskId)).includes(`claimed ${taskId}`));
    expect(await servedLog(taskId)).toContain(`claimed ${taskId}`);

    expect(await stopCli(cli)).toBe(0);
    server = undefined;

    const recordedLog = await taskLog(taskId);
    expect(recordedLog).toContain(`claimed ${taskId}`);
    // The echo of the command the host built, and the session's end: a log that
    // stops mid-output cannot say whether the work stopped or the log did.
    expect(recordedLog).toContain("$ stelis claim");
    expect(recordedLog).toContain("Tidy the imports.");
    expect(recordedLog).toContain("[stelis] session exited with code");
  });

  // A human interrupts the agent: `claude` prints its resume line and exits 0
  // with nothing reported. The end of the session is the task's outcome: no
  // second session is coming, so `pending` would say it was waiting for one.
  test("a session that exits without reporting fails its task through the task's own onFail", async () => {
    const taskId = await seedPendingTask(pool, "chore", { prompt: "Tidy the imports." });
    const stub = await stubFiles();
    // The stub claims through the fixture's command, then exits at once.
    await startWithSessions(stub, "0");

    await until(async () => (await tasks())[0]?.status === "failed");
    const task = (await tasks())[0]!;
    expect(task.data).toMatchObject({
      reason: expect.stringContaining("exited with code 0"),
    });

    const events = await taskEvents(taskId);
    expect(events).toContain("stelis.TaskClaimed");
    expect(events).toContain("stelis.TaskFailed");
    // The project's own outcome event, which is what a pipeline waits for.
    expect(events).toContain("ChoreFailed");
    expect(events).not.toContain("stelis.TaskReleased");
  });

  // The consequence that matters most: a run whose one step was interrupted ends,
  // rather than sitting in its working state until a restart abandons it.
  test("a pipeline whose dispatched session is interrupted reaches its final state", async () => {
    await startWithSessions(await stubFiles(), "0");
    const requested = await send({
      type: "ChoreRequested",
      payload: { prompt: "Tidy the imports." },
    });

    await until(async () => (await pipelines())[0]?.status === "done");
    expect((await pipelines())[0]).toMatchObject({
      name: "tidyOnRequest",
      status: "done",
      stateValue: "failed",
    });
    expect((await tasks())[0]!.status).toBe("failed");

    // The command is in the log, and the chore's dispatch points back at it.
    const dispatched = (await taskLifecycle((await tasks())[0]!.taskId)).find(
      (event) => event.type === "stelis.TaskDispatched",
    );
    expect(requested.kind).toBe("command");
    expect(dispatched).toMatchObject({
      causationId: requested.id,
      correlationId: requested.correlationId,
    });
  });

  // A session is ephemeral by construction; the task it held is not.
  test("boot releases a task left claimed by a session the last process took with it", async () => {
    const taskId = await seedPendingTask(pool, "chore", { prompt: "Tidy the imports." });
    const stub = await stubFiles();
    const cli = await startWithSessions(stub);
    await until(async () => (await tasks())[0]?.status === "running");

    // SIGKILL: no unwind, no hand-back, so the task is stranded `running`.
    cli.child.kill("SIGKILL");
    await cli.exited;
    server = undefined;
    expect(await foldedTask(taskId)).toMatchObject({
      status: "running",
      claimedBy: sessionOrigin(taskId),
    });

    // The next boot sweeps it, and works it again: the task survived, the
    // session did not.
    await startWithSessions(await stubFiles());
    await until(async () => (await tasks())[0]?.status === "running");
    const events = await taskEvents(taskId);
    expect(events).toContain("stelis.TaskReleased");
    expect(events.filter((type) => type === "stelis.TaskClaimed")).toHaveLength(2);
  });
});

// What is in `task_logs` for a task, read straight from Postgres, the only way
// left once the server that recorded it is gone.
async function taskLog(taskId: string): Promise<string> {
  return (await new TaskLogStore(pool).read(taskId)).join("");
}

// The same log as the dashboard reads it.
async function servedLog(taskId: string): Promise<string> {
  const response = await fetch(
    `http://localhost:${server!.port}/api/tasks/${encodeURIComponent(taskId)}/logs`,
  );
  return ((await response.json()) as { chunks: string[] }).chunks.join("");
}

// Every event recorded against a task, in order.
async function taskEvents(taskId: string): Promise<string[]> {
  return (await taskLifecycle(taskId)).map((event) => event.type);
}

async function taskLifecycle(taskId: string): Promise<Envelope[]> {
  const log = new EventLog({
    store: new EventStore(pool),
    registry: buildEventRegistry(stelisEvents),
  });
  const events: Envelope[] = [];
  for await (const event of log.read()) {
    if (event.taskId === taskId) events.push(event);
  }
  return events;
}
