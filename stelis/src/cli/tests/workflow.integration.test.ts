// Workflows under a real `stelis start`: steps as real PTY runs, a structured
// result reported through the real CLI, and what a restart leaves behind.

import { mkdtemp, writeFile, chmod } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";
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
import type { Envelope } from "../../event-store/event.js";
import { WORKFLOW_STEP_TASK_TYPE } from "../../stelisTasks.js";
import type { TaskState } from "../../tasks/task-board.js";
import type { WorkflowInstance } from "../../tasks/workflow-router.js";

const { name: testDb, url: testUrl } = testDatabase("workflow_cli_test");

const projectDir = fileURLToPath(
  new URL("../../../test/fixtures/workflow-project", import.meta.url),
);

let pool!: Pool;
// This repo's built `stelis`, so a step command resolves it without an install.
let binDir!: string;
let server: StartedCli | undefined;

beforeAll(async () => {
  await withAdmin(`create database ${testDb}`);
  pool = new Pool({ connectionString: testUrl });
  binDir = await mkdtemp(join(tmpdir(), "stelis-workflow-bin-"));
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

async function startWorkflows(): Promise<StartedCli> {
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

async function emit(type: string, payload: Record<string, unknown>): Promise<void> {
  const response = await fetch(`http://localhost:${server!.port}/api/events`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ type, payload }),
  });
  expect(response.ok).toBe(true);
}

async function workflows(): Promise<WorkflowInstance[]> {
  const response = await fetch(`http://localhost:${server!.port}/api/workflows`);
  return ((await response.json()) as { workflows: WorkflowInstance[] }).workflows;
}

async function send(type: string, payload: Record<string, unknown>): Promise<Envelope> {
  const response = await fetch(`http://localhost:${server!.port}/api/commands`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ type, payload }),
  });
  expect(response.ok).toBe(true);
  return (await response.json()) as Envelope;
}

async function tasks(): Promise<TaskState[]> {
  const response = await fetch(`http://localhost:${server!.port}/api/tasks`);
  return ((await response.json()) as { tasks: TaskState[] }).tasks;
}

async function taskLog(taskId: string): Promise<string> {
  const response = await fetch(`http://localhost:${server!.port}/api/tasks/${taskId}/logs`);
  return ((await response.json()) as { chunks: string[] }).chunks.join("");
}

async function loggedEvents(query = ""): Promise<Envelope[]> {
  const response = await fetch(`http://localhost:${server!.port}/api/events${query}`);
  return ((await response.json()) as { events: Envelope[] }).events;
}

test("a trigger runs the workflow's steps to done, result flowing between them", async () => {
  await startWorkflows();
  await emit("IssueAssigned", { url: "https://issues/7" });

  await expect
    .poll(async () => (await workflows()).find((w) => w.name === "issueFlow")?.status, {
      timeout: 30_000,
    })
    .toBe("done");

  const instance = (await workflows()).find((w) => w.name === "issueFlow")!;
  expect(instance.stepsCompleted).toBe(3);
  expect(instance.orphanedOutcomes).toEqual([]);

  // Every step is a Run of the reserved type, under the instance's id.
  const steps = (await tasks()).filter((t) => t.taskType === WORKFLOW_STEP_TASK_TYPE);
  expect(steps).toHaveLength(3);
  expect(steps.every((t) => t.status === "succeeded")).toBe(true);
  expect(steps.every((t) => t.workflowId === instance.workflowId)).toBe(true);

  // The rejected report printed its zod issues; the corrected one carried the plan.
  const planStep = steps.find(
    (t) =>
      typeof t.input["command"] === "string" && (t.input["command"] as string).includes("--data"),
  )!;
  const log = await taskLog(planStep.taskId);
  expect(log).toMatch(/expected string/);
  expect(planStep.data).toEqual({ plan: "plan for https://issues/7" });

  // The third step consumed the plan, and the handler's emit landed.
  const echoStep = steps.find(
    (t) =>
      typeof t.input["command"] === "string" && (t.input["command"] as string).startsWith("echo"),
  )!;
  expect(echoStep.input["command"]).toBe('echo "consumed: plan for https://issues/7"');
  const shipped = (await loggedEvents()).find((e) => e.type === "PlanShipped");
  expect(shipped?.payload).toEqual({ plan: "plan for https://issues/7" });

  // Each step is one start and one completion, its outcome event caused by it.
  const events = await loggedEvents();
  for (const step of steps) {
    const own = events.filter((e) => e.taskId === step.taskId).map((e) => e.type);
    expect(own.filter((type) => type !== "stelis.RunCompletionRejected")).toEqual([
      "stelis.RunStarted",
      "stelis.RunSucceeded",
      "stelis.WorkflowStepSucceeded",
    ]);
  }
}, 60_000);

test("a restart abandons the in-flight instance and closes its step", async () => {
  await startWorkflows();
  const requested = await send("SlowRequested", {});

  await expect
    .poll(
      async () =>
        (await workflows()).find((w) => w.name === "slowFlow")?.currentStepTaskId !== undefined,
      { timeout: 30_000 },
    )
    .toBe(true);

  // The command sits in the log immediately before the step it caused, and only
  // a reader asking for commands sees it.
  const both = await loggedEvents("?kinds=event&kinds=command");
  const at = both.findIndex((e) => e.id === requested.id);
  expect(both[at]).toMatchObject({ kind: "command", type: "SlowRequested" });
  expect(both[at + 1]).toMatchObject({
    type: "stelis.RunStarted",
    causationId: requested.id,
    correlationId: requested.correlationId,
  });
  expect((await loggedEvents()).some((e) => e.id === requested.id)).toBe(false);

  await stopCli(server!);
  await startWorkflows();

  const abandoned = (await workflows()).find((w) => w.name === "slowFlow");
  expect(abandoned?.status).toBe("abandoned");

  // Shutdown killed the process, so the run closed rather than waiting for a sweep.
  const step = (await tasks()).find((t) => t.taskType === WORKFLOW_STEP_TASK_TYPE);
  expect(step?.status).toBe("failed");
}, 60_000);
