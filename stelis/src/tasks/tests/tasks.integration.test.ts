import { afterAll, afterEach, beforeEach, describe, expect, test } from "vitest";
import { Pool } from "pg";
import { uuidv7 } from "uuidv7";
import { z } from "zod";
import { buildEventRegistry, event } from "../../event-store/event.js";
import { EventStore } from "../../event-store/event-store.js";
import { EventLog } from "../../event-store/event-log.js";
import { WorkflowRouter, type WorkflowInstance } from "../workflow-router.js";
import { defineWorkflow } from "../workflow.js";
import { createStelisServer, type StelisServer } from "../../server/server.js";
import { RunStarted, stelisEvents } from "../../stelisEvents.js";
import { BOT_SESSION_TASK_TYPE, WORKFLOW_STEP_TASK_TYPE } from "../../stelisTasks.js";
import { TaskBoard, type TaskState } from "../task-board.js";
import { TaskService } from "../task-service.js";

const connectionString =
  process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis";

const pool = new Pool({ connectionString });

const Started = event("Started", z.object({}));

const registry = buildEventRegistry({ ...stelisEvents, Started });

// A workflow that stays running: it exists so a run can carry the id of an
// instance that is still live, the case `orphaned: false` reports.
const watched = defineWorkflow({
  name: "watched",
  trigger: Started,
  handler: (_, { signal }) =>
    new Promise<void>((resolve) => {
      signal.addEventListener("abort", () => resolve(), { once: true });
    }),
});

let schema: string;
let log: EventLog;
let taskBoard: TaskBoard;
let taskService: TaskService;
let workflowRouter: WorkflowRouter;
let server: StelisServer;
let base: string;
let counter = 0;
// Each step's `result` schema, as the step host registers it while the run is open.
let stepSchemas: Map<string, z.ZodObject>;

beforeEach(async () => {
  schema = `test_tasks_${process.pid}_${counter++}`;
  await pool.query(`drop schema if exists "${schema}" cascade`);
  const store = new EventStore(pool, { schema });
  await store.ensureSchema();
  log = new EventLog({ store, registry });
  taskBoard = new TaskBoard({ log });
  await taskBoard.start();
  workflowRouter = new WorkflowRouter({
    log,
    workflows: [watched],
    executor: { run: () => Promise.reject(new Error("no steps here")) },
  });
  await workflowRouter.start();
  stepSchemas = new Map();
  taskService = new TaskService({
    log,
    taskBoard,
    successSchemaOf: (taskId) => stepSchemas.get(taskId),
  });
  server = createStelisServer({
    log,
    events: registry,
    workflowRouter,
    taskService,
  });
  base = `http://127.0.0.1:${await server.listen(0)}`;
});

afterEach(async () => {
  await workflowRouter.stop();
  taskBoard.stop();
  await server.close();
  await pool.query(`drop schema if exists "${schema}" cascade`);
});

afterAll(async () => {
  await pool.end();
});

function post(path: string, body?: unknown): Promise<Response> {
  return fetch(`${base}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
}

interface ErrorBody {
  error: { code: string; message: string; details?: { path: string[] }[] };
}

const errorOf = async (res: Response) => ((await res.json()) as ErrorBody).error;

async function until(predicate: () => boolean, what: string): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`timed out waiting for ${what}`);
}

// A step started the way the step host starts one, with a `result` schema
// requiring a `sha`. The board folds off the live tail, so this waits for the
// run to land on it.
async function started(
  options: { workflowId?: string; taskType?: string; input?: Record<string, unknown> } = {},
): Promise<string> {
  const taskId = uuidv7();
  const taskType = options.taskType ?? WORKFLOW_STEP_TASK_TYPE;
  if (taskType === WORKFLOW_STEP_TASK_TYPE) stepSchemas.set(taskId, z.object({ sha: z.string() }));
  await log.append(
    RunStarted.create({
      taskId,
      taskType,
      input: options.input ?? { workflow: "rebase", command: "git rebase main" },
    }),
    { origin: "test", taskId, workflowId: options.workflowId },
  );
  await until(() => taskBoard.get(taskId) !== undefined, `run ${taskId} to fold`);
  return taskId;
}

async function polling(
  taskId: string,
  query = "?timeoutMs=10000",
): Promise<{ response: Promise<Response> }> {
  const before = taskService.waiterCount;
  const response = fetch(`${base}/api/tasks/${taskId}/wait${query}`);
  await until(() => taskService.waiterCount > before, "the long poll to register");
  return { response };
}

async function liveWorkflowId(): Promise<string> {
  await post("/api/events", { type: "Started", payload: {} });
  for (let attempt = 0; attempt < 100; attempt++) {
    const res = await fetch(`${base}/api/workflows`);
    const { workflows } = (await res.json()) as { workflows: WorkflowInstance[] };
    const running = workflows.find((w) => w.status === "running");
    if (running) return running.workflowId;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("no running workflow instance appeared");
}

test("the removed Ask endpoint returns 404", async () => {
  const taskId = await started();
  const response = await post(`/api/tasks/${taskId}/ask`, { questions: { base: "Which base?" } });
  expect(response.status).toBe(404);
});

describe("GET /api/tasks/:id/wait", () => {
  test("times out with 204 and picks up a later completion on the next poll", async () => {
    const taskId = await started();

    const timedOut = await fetch(`${base}/api/tasks/${taskId}/wait?timeoutMs=30`);
    expect(timedOut.status).toBe(204);

    const { response: waiting } = await polling(taskId);
    await post(`/api/tasks/${taskId}/success`, { data: { sha: "abc123" } });

    const waited = await waiting;
    expect(waited.status).toBe(200);
    expect(await waited.json()).toEqual({ status: "succeeded", data: { sha: "abc123" } });
  });

  test("returns the outcome of an already-completed task without waiting", async () => {
    const taskId = await started();
    await post(`/api/tasks/${taskId}/fail`, { data: { reason: "no upstream" } });

    const res = await fetch(`${base}/api/tasks/${taskId}/wait?timeoutMs=10000`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "failed", data: { reason: "no upstream" } });
  });

  test("releases the waiter when the client disconnects", async () => {
    const taskId = await started();

    const controller = new AbortController();
    void fetch(`${base}/api/tasks/${taskId}/wait?timeoutMs=10000`, {
      signal: controller.signal,
    }).catch(() => {});
    await until(() => taskService.waiterCount === 1, "the long poll to register");

    controller.abort();
    await until(() => taskService.waiterCount === 0, "the waiter to be released");
  });

  test("is a 404 for an unknown task", async () => {
    const res = await fetch(`${base}/api/tasks/nope/wait?timeoutMs=10000`);
    expect(res.status).toBe(404);
    expect((await errorOf(res)).code).toBe("unknown_task");
  });

  test("rejects an unparseable timeout rather than picking one", async () => {
    const taskId = await started();
    const res = await fetch(`${base}/api/tasks/${taskId}/wait?timeoutMs=soon`);
    expect(res.status).toBe(400);
    expect((await errorOf(res)).code).toBe("invalid_timeout");
  });
});

describe("completion endpoints", () => {
  test("rejects data that fails the outcome schema, then accepts the retry", async () => {
    const taskId = await started();

    const invalid = await post(`/api/tasks/${taskId}/success`, { data: {} });
    expect(invalid.status).toBe(400);
    const error = await errorOf(invalid);
    expect(error.code).toBe("invalid_completion_data");
    expect(error.details![0]!.path).toEqual(["sha"]);
    // The rejection left the run open, which is what makes the retry possible.
    expect(taskBoard.get(taskId)!.status).toBe("running");

    const retried = await post(`/api/tasks/${taskId}/success`, { data: { sha: "abc123" } });
    expect(retried.status).toBe(200);

    const again = await post(`/api/tasks/${taskId}/success`, { data: { sha: "abc123" } });
    expect(again.status).toBe(409);
    expect((await errorOf(again)).code).toBe("task_already_terminal");
  });

  test("is a 404 for an unknown task", async () => {
    const res = await post("/api/tasks/nope/success", { data: {} });
    expect(res.status).toBe(404);
    expect((await errorOf(res)).code).toBe("unknown_task");
  });

  test("reports orphaned when the task's workflow instance is no longer live", async () => {
    const taskId = await started({ workflowId: "01900000-0000-7000-8000-000000000000" });

    const res = await post(`/api/tasks/${taskId}/success`, { data: { sha: "abc123" } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ orphaned: true });
  });

  test("reports not orphaned when the instance is still running", async () => {
    const taskId = await started({ workflowId: await liveWorkflowId() });

    const res = await post(`/api/tasks/${taskId}/fail`, { data: { reason: "no upstream" } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ orphaned: false });
  });
});

describe("GET /api/tasks", () => {
  const list = async (query = ""): Promise<TaskState[]> => {
    const res = await fetch(`${base}/api/tasks${query}`);
    expect(res.status).toBe(200);
    return ((await res.json()) as { tasks: TaskState[] }).tasks;
  };

  test("returns folded snapshots in start order", async () => {
    const first = await started({ input: { workflow: "rebase", command: "true" } });
    const second = await started();
    await post(`/api/tasks/${first}/success`, { data: { sha: "abc123" } });
    await until(() => taskBoard.get(first)!.status === "succeeded", "the completion to fold");

    const tasks = await list();
    expect(tasks.map((t) => t.taskId)).toEqual([first, second]);
    expect(tasks[0]!.status).toBe("succeeded");
    expect(tasks[0]!.input).toEqual({ workflow: "rebase", command: "true" });
    expect(tasks[1]!.status).toBe("running");
  });

  test("filters by run type", async () => {
    const step = await started();
    await started({ taskType: BOT_SESSION_TASK_TYPE, input: { bot: "b", chatId: "c" } });

    expect((await list(`?type=${WORKFLOW_STEP_TASK_TYPE}`)).map((t) => t.taskId)).toEqual([step]);
  });
});
