import { mkdtemp, writeFile, chmod } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vite-plus/test";
import { Pool } from "pg";
import {
  cliPath,
  killSpawned,
  startServer,
  stopCli,
  testDatabase,
  withAdmin,
  type StartedCli,
} from "../../../test/helpers/cli.js";
import type { CommandReceipt } from "../../core/eventsourcing/definitions/command.js";
import type { Envelope } from "../../core/eventsourcing/definitions/event.js";
import { STEP_RUN_TYPE } from "../../core/system/definitions/stelis-runs.js";
import type { RunState } from "../../core/runs/projections/run-fold.js";
import type { CommandInstance } from "../../core/runs/services/reaction-router.js";

const { name: testDb, url: testUrl } = testDatabase("handler_steps_cli_test");

const projectDir = fileURLToPath(new URL("../../../test/fixtures/step-project", import.meta.url));

let pool!: Pool;
let binDir!: string;
let server: StartedCli | undefined;

beforeAll(async () => {
  await withAdmin(`create database ${testDb}`);
  pool = new Pool({ connectionString: testUrl });
  binDir = await mkdtemp(join(tmpdir(), "stelis-steps-bin-"));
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
  if (server !== undefined) {
    await stopCli(server).catch(() => {});
  }
  server = undefined;
  killSpawned();
});

async function startProject(): Promise<StartedCli> {
  server = await startServer(
    {
      DATABASE_URL: testUrl,
      STELIS_PORT: "0",
      PATH: `${binDir}${delimiter}${process.env.PATH}`,
    },
    projectDir,
  );
  return server;
}

async function inFlight(): Promise<CommandInstance[]> {
  const response = await fetch(`http://localhost:${server!.port}/api/commands`);
  return ((await response.json()) as { commands: CommandInstance[] }).commands;
}

async function commandEnd(command: Envelope): Promise<Envelope | undefined> {
  return (await loggedEvents()).find(
    (e) => e.type.startsWith("stelis.Command") && e.causationId === command.id,
  );
}

async function send(type: string, payload: Record<string, unknown>): Promise<Envelope> {
  const response = await fetch(`http://localhost:${server!.port}/api/commands`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ type, payload }),
  });
  expect(response.ok).toBe(true);
  return ((await response.json()) as CommandReceipt).command;
}

async function runs(): Promise<RunState[]> {
  const response = await fetch(`http://localhost:${server!.port}/api/runs`);
  return ((await response.json()) as { runs: RunState[] }).runs;
}

async function loggedEvents(query = ""): Promise<Envelope[]> {
  const response = await fetch(`http://localhost:${server!.port}/api/events${query}`);
  return ((await response.json()) as { events: Envelope[] }).events;
}

test("a command's handler runs CLI commands to done, one's output feeding the next", async () => {
  await startProject();
  const assigned = await send("AssignIssue", { url: "https://issues/7" });

  await expect
    .poll(async () => (await commandEnd(assigned))?.type, { timeout: 30_000 })
    .toBe("stelis.CommandHandled");
  expect(await inFlight()).toEqual([]);

  const executed = (await loggedEvents("?kinds=command")).filter(
    (e) => e.type === "stelis.ExecuteCliCommand",
  );
  expect(executed.every((e) => e.causationId === assigned.id)).toBe(true);
  const steps = (await runs()).filter((t) => t.runType === STEP_RUN_TYPE);
  expect(steps.map((t) => t.tags["command"])).toEqual([
    "true",
    'echo "plan for https://issues/7"',
    'echo "consumed: plan for https://issues/7"',
  ]);
  expect(steps.every((t) => t.status === "succeeded")).toBe(true);
  expect(steps.map((t) => t.tags["commandId"])).toEqual(executed.map((e) => e.id));
  expect(steps.every((t) => t.tags["handler"] === "stelis.ExecuteCliCommand")).toBe(true);
  const shipped = (await loggedEvents()).find((e) => e.type === "PlanShipped");
  expect(shipped?.payload).toEqual({ plan: "plan for https://issues/7" });

  const events = await loggedEvents();
  for (const step of steps) {
    const own = events.filter((e) => e.runId === step.runId).map((e) => e.type);
    expect(own.filter((type) => type !== "stelis.StepExited")).toEqual([
      "stelis.RunStarted",
      "stelis.RunSucceeded",
    ]);
    expect(own.filter((type) => type === "stelis.StepExited")).toHaveLength(1);
  }
}, 60_000);

test("shutdown cancels the running command and a restart closes its step", async () => {
  await startProject();
  const requested = await send("SlowRequested", {});

  const executing = async () =>
    (await inFlight()).find((c) => c.command === "stelis.ExecuteCliCommand");
  await expect
    .poll(async () => (await executing())?.runIds.length ?? 0, { timeout: 30_000 })
    .toBe(1);
  expect((await inFlight()).find((c) => c.commandId === requested.id)).toMatchObject({
    command: "SlowRequested",
    status: "running",
  });

  const eventsAndCommands = await loggedEvents("?kinds=event&kinds=command");
  const at = eventsAndCommands.findIndex((e) => e.id === requested.id);
  expect(eventsAndCommands.slice(at, at + 3)).toMatchObject([
    { kind: "command", type: "SlowRequested" },
    { kind: "command", type: "stelis.ExecuteCliCommand", causationId: requested.id },
    { type: "stelis.RunStarted", correlationId: requested.correlationId },
  ]);
  expect((await loggedEvents()).some((e) => e.id === requested.id)).toBe(false);

  await stopCli(server!);
  await startProject();

  expect(await inFlight()).toEqual([]);
  expect(await commandEnd(requested)).toMatchObject({
    type: "stelis.CommandFailed",
    payload: { commandId: requested.id, cancelled: true },
  });
  const step = (await runs()).find((t) => t.runType === STEP_RUN_TYPE);
  expect(step?.status).toBe("failed");
}, 60_000);
