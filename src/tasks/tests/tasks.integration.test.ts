import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, test } from "vitest";
import { Pool } from "pg";
import { z } from "zod";
import { CheckpointService } from "../../checkpoints/checkpoint-service.js";
import { buildEventRegistry, event } from "../../event-store/event.js";
import { EventStore } from "../../event-store/event-store.js";
import { EventLog } from "../../event-store/event-log.js";
import { definePipeline, type PipelineSetup } from "../../pipelines/pipeline.js";
import { PipelineRouter, type PipelineInstance } from "../../pipelines/pipeline-router.js";
import {
  bindTasks,
  buildTaskRegistry,
  installRuntime,
  uninstallRuntime,
} from "../../pipelines/runtime.js";
import { createOrchidServer, type OrchidServer } from "../../server/server.js";
import { orchidEvents } from "../../orchidEvents.js";
import { ASK_TASK_TYPE } from "../../orchidTasks.js";
import { TaskBoard, type TaskState } from "../task-board.js";
import { task } from "../task.js";
import { TaskService } from "../task-service.js";

const connectionString =
  process.env.DATABASE_URL ?? "postgres://orchid:orchid@localhost:5432/orchid";

const pool = new Pool({ connectionString });

// Checkpoints have their own suite; here the service only has to exist, so it
// writes into a throwaway directory.
const tmp = join(tmpdir(), "orchid-tasks-");

const Rebased = event("Rebased", z.object({ owner: z.string(), sha: z.string() }));
const RebaseFailed = event("RebaseFailed", z.object({ owner: z.string(), reason: z.string() }));
const Started = event("Started", z.object({}));

const rebase = task({
  input: z.object({ owner: z.string(), branch: z.string().optional() }),
  onSuccess: Rebased,
  onFail: RebaseFailed,
  prompt: ({ taskId, input }) => `Rebase ${input.owner}. Finish task ${taskId}.`,
});

const groom = task({
  input: z.object({ owner: z.string() }),
  onSuccess: Rebased,
  onFail: RebaseFailed,
  prompt: ({ taskId, input }) => `Groom ${input.owner}, then finish ${taskId}.`,
});

// No prompt at all: a task whose type and input are the whole brief.
const sweep = task({
  input: z.object({ owner: z.string() }),
  onSuccess: Rebased,
  onFail: RebaseFailed,
});

// A prompt that throws: the project's bug, which a claim has to report as such.
const brittle = task({
  input: z.object({ owner: z.string() }),
  onSuccess: Rebased,
  onFail: RebaseFailed,
  prompt: ({ input }) => (input as unknown as { missing: { deep: string } }).missing.deep,
});

const registry = buildEventRegistry({ ...orchidEvents, Rebased, RebaseFailed, Started });
const taskRegistry = buildTaskRegistry({ rebase, groom, brittle, sweep });

// A pipeline that stays running: it exists so a task can carry the id of an
// instance that is still live, the case `orphaned: false` reports.
const watched = definePipeline({
  name: "watched",
  trigger: Started,
  input: () => ({}),
  machine: (setup: PipelineSetup<{}>) =>
    setup({ types: { context: {} as object, input: {} as object } }).createMachine({
      id: "watched",
      context: () => ({}),
      initial: "working",
      states: { working: {} },
    }),
});

let schema: string;
let log: EventLog;
let taskBoard: TaskBoard;
let taskService: TaskService;
let pipelineRouter: PipelineRouter;
let server: OrchidServer;
let base: string;
let counter = 0;

// Dispatch as a pipeline action would, so the dispatched task carries lineage.
const tasks = bindTasks({ rebase, groom, brittle, sweep }, { origin: "test" });
const tasksOfPipeline = (pipelineId: string) =>
  bindTasks({ rebase }, { origin: "test", pipelineId });

beforeEach(async () => {
  schema = `test_tasks_${process.pid}_${counter++}`;
  await pool.query(`drop schema if exists "${schema}" cascade`);
  const store = new EventStore(pool, { schema });
  await store.ensureSchema();
  log = new EventLog({ store, registry });
  taskBoard = new TaskBoard({ log });
  await taskBoard.start();
  pipelineRouter = new PipelineRouter({ log, pipelines: [watched], tasks: { rebase } });
  await pipelineRouter.start();
  installRuntime({ log, registry: taskRegistry });
  taskService = new TaskService({ log, taskBoard, taskRegistry });
  server = createOrchidServer({
    log,
    events: registry,
    pipelineRouter,
    taskService,
    checkpoints: new CheckpointService({ log, taskBoard, projectRoot: mkdtempSync(tmp) }),
  });
  base = `http://127.0.0.1:${await server.listen(0)}`;
});

afterEach(async () => {
  uninstallRuntime();
  pipelineRouter.stop();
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

// The board folds off the live tail, so a task exists on it a few ticks after the
// append that dispatched it. Every request that names a task waits for that.
const folded = (taskId: string) =>
  until(() => taskBoard.get(taskId) !== undefined, `task ${taskId} to fold`);

async function dispatched(
  input: { owner: string; branch?: string },
  pipelineId?: string,
): Promise<string> {
  const registryForDispatch = pipelineId === undefined ? tasks : tasksOfPipeline(pipelineId);
  const { taskId } = await registryForDispatch.rebase(input);
  await folded(taskId);
  return taskId;
}

// Claims a task and returns its id, asserting the claim landed.
async function claimed(body: unknown = {}): Promise<string> {
  const res = await post("/api/tasks/claim", body);
  expect(res.status).toBe(200);
  return ((await res.json()) as { taskId: string }).taskId;
}

async function askedOn(taskId: string, questions: Record<string, string>): Promise<string> {
  const res = await post(`/api/tasks/${taskId}/ask`, { questions });
  expect(res.status).toBe(202);
  const { askId } = (await res.json()) as { askId: string };
  await folded(askId);
  return askId;
}

// Starts a long poll and resolves once the service is actually holding it, so the
// completion under test cannot land before the waiter is registered. The response
// stays wrapped so awaiting this does not await the poll itself.
async function polling(
  taskId: string,
  query = "?timeoutMs=10000",
): Promise<{ response: Promise<Response> }> {
  const before = taskService.waiterCount;
  const response = fetch(`${base}/api/tasks/${taskId}/wait${query}`);
  await until(() => taskService.waiterCount > before, "the long poll to register");
  return { response };
}

async function livePipelineId(): Promise<string> {
  await post("/api/events", { type: "Started", payload: {} });
  for (let attempt = 0; attempt < 100; attempt++) {
    const res = await fetch(`${base}/api/pipelines`);
    const { pipelines } = (await res.json()) as { pipelines: PipelineInstance[] };
    const running = pipelines.find((p) => p.status === "running");
    if (running) return running.pipelineId;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("no running pipeline instance appeared");
}

describe("the ask lifecycle over HTTP", () => {
  test("claim, ask, answer from a second connection, then complete the parent", async () => {
    const taskId = await dispatched({ owner: "acme", branch: "main" });

    const claim = await post("/api/tasks/claim", {});
    expect(claim.status).toBe(200);
    expect(await claim.json()).toMatchObject({
      taskId,
      taskType: "rebase",
      input: { owner: "acme", branch: "main" },
      prompt: `Rebase acme. Finish task ${taskId}.`,
    });

    const askId = await askedOn(taskId, { base: "which base branch?" });
    const { response: waiting } = await polling(askId);

    const answered = await post(`/api/tasks/${askId}/success`, {
      data: { answers: { base: "main" } },
    });
    expect(answered.status).toBe(200);

    const waited = await waiting;
    expect(waited.status).toBe(200);
    expect(await waited.json()).toEqual({
      status: "succeeded",
      data: { answers: { base: "main" } },
    });

    const done = await post(`/api/tasks/${taskId}/success`, { data: { sha: "abc123" } });
    expect(done.status).toBe(200);
    expect(await done.json()).toEqual({ orphaned: false });
  });

  test("abandons a pending ask when its parent completes, releasing the waiter", async () => {
    const taskId = await dispatched({ owner: "acme" });
    await claimed();
    const askId = await askedOn(taskId, { base: "which base branch?" });
    const { response: waiting } = await polling(askId);

    await post(`/api/tasks/${taskId}/success`, { data: { sha: "abc123" } });

    const waited = await waiting;
    expect(waited.status).toBe(200);
    const outcome = (await waited.json()) as { status: string; data: { reason: string } };
    expect(outcome.status).toBe("failed");
    expect(outcome.data.reason).toContain(taskId);
  });

  test("accepts an answer under a key that was never asked", async () => {
    const taskId = await dispatched({ owner: "acme" });
    const askId = await askedOn(taskId, { base: "which base branch?" });

    const res = await post(`/api/tasks/${askId}/success`, {
      data: { answers: { colour: "red" } },
    });
    expect(res.status).toBe(200);
  });

  test("rejects an ask against a task that is already terminal", async () => {
    const taskId = await dispatched({ owner: "acme" });
    await post(`/api/tasks/${taskId}/success`, { data: { sha: "abc123" } });

    const res = await post(`/api/tasks/${taskId}/ask`, { questions: { base: "?" } });
    expect(res.status).toBe(409);
    expect((await errorOf(res)).code).toBe("task_already_terminal");
  });
});

describe("POST /api/tasks/claim", () => {
  test("gives one pending task to exactly one of two concurrent claims", async () => {
    await dispatched({ owner: "acme" });

    const [first, second] = await Promise.all([
      post("/api/tasks/claim", {}),
      post("/api/tasks/claim", {}),
    ]);

    expect([first.status, second.status].sort()).toEqual([200, 404]);
    const loser = first.status === 404 ? first : second;
    expect((await errorOf(loser)).code).toBe("no_pending_task");
  });

  test("reports no pending task when nothing matches the filters", async () => {
    await dispatched({ owner: "acme" });

    const res = await post("/api/tasks/claim", {
      filters: { strict: { owner: "other" } },
    });
    expect(res.status).toBe(404);
    expect((await errorOf(res)).code).toBe("no_pending_task");
  });

  test("skips a reserved task type unless the claim names it", async () => {
    const taskId = await dispatched({ owner: "acme" });
    await claimed();
    const askId = await askedOn(taskId, { base: "which base branch?" });

    const unfiltered = await post("/api/tasks/claim", {});
    expect(unfiltered.status).toBe(404);

    expect(await claimed({ type: ASK_TASK_TYPE })).toBe(askId);
  });

  test("carries the prompt the task's definition writes", async () => {
    const { taskId } = await tasks.groom({ owner: "acme" });
    await folded(taskId);

    const res = await post("/api/tasks/claim", { type: "groom" });

    expect(res.status).toBe(200);
    expect((await res.json()) as { prompt: string }).toMatchObject({
      taskId,
      prompt: `Groom acme, then finish ${taskId}.`,
    });
  });

  test("runs the prompt over the claimed task's own input", async () => {
    const taskId = await dispatched({ owner: "acme" });

    const res = await post("/api/tasks/claim", {});
    const { prompt } = (await res.json()) as { prompt: string };

    expect(prompt).toBe(`Rebase acme. Finish task ${taskId}.`);
  });

  test("names the task type when its prompt throws, leaving the task pending", async () => {
    const { taskId } = await tasks.brittle({ owner: "acme" });
    await folded(taskId);

    const res = await post("/api/tasks/claim", { type: "brittle" });

    const error = await errorOf(res);
    expect(error.code).toBe("prompt_render_failed");
    expect(error.message).toContain('task type "brittle"');
    expect(taskBoard.get(taskId)?.status).toBe("pending");
  });
});

describe("GET /api/tasks/:id/prompt", () => {
  test("matches what a claim of the same task would carry", async () => {
    const { taskId } = await tasks.groom({ owner: "acme" });
    await folded(taskId);

    const shown = await fetch(`${base}/api/tasks/${taskId}/prompt`);
    expect(shown.status).toBe(200);
    const { prompt } = (await shown.json()) as { prompt: string };

    const claim = await post("/api/tasks/claim", { taskId });
    expect(((await claim.json()) as { prompt: string }).prompt).toBe(prompt);
  });

  test("is a 404 for a task the log has never seen", async () => {
    const res = await fetch(`${base}/api/tasks/nope/prompt`);

    expect(res.status).toBe(404);
    expect((await errorOf(res)).code).toBe("unknown_task");
  });

  // `prompt` is optional on a definition, and nothing stands in for one it does
  // not write: `null` is the answer, and a claim carries no prompt either.
  test("is null for a task type that defines no prompt, which claims all the same", async () => {
    const { taskId } = await tasks.sweep({ owner: "acme" });
    await folded(taskId);

    const shown = await fetch(`${base}/api/tasks/${taskId}/prompt`);
    expect(shown.status).toBe(200);
    expect(await shown.json()).toEqual({ prompt: null });

    const claim = await post("/api/tasks/claim", { taskId });
    expect(claim.status).toBe(200);
    const claimed = (await claim.json()) as { taskId: string; prompt?: string };
    expect(claimed.taskId).toBe(taskId);
    expect(claimed.prompt).toBeUndefined();
  });
});

describe("GET /api/tasks/:id/wait", () => {
  test("times out with 204 and picks up a later completion on the next poll", async () => {
    const taskId = await dispatched({ owner: "acme" });

    const timedOut = await fetch(`${base}/api/tasks/${taskId}/wait?timeoutMs=30`);
    expect(timedOut.status).toBe(204);

    const { response: waiting } = await polling(taskId);
    await post(`/api/tasks/${taskId}/success`, { data: { sha: "abc123" } });

    const waited = await waiting;
    expect(waited.status).toBe(200);
    expect(await waited.json()).toEqual({ status: "succeeded", data: { sha: "abc123" } });
  });

  test("returns the outcome of an already-completed task without waiting", async () => {
    const taskId = await dispatched({ owner: "acme" });
    await post(`/api/tasks/${taskId}/fail`, { data: { reason: "no upstream" } });

    const res = await fetch(`${base}/api/tasks/${taskId}/wait?timeoutMs=10000`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "failed", data: { reason: "no upstream" } });
  });

  test("releases the waiter when the client disconnects", async () => {
    const taskId = await dispatched({ owner: "acme" });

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
    const taskId = await dispatched({ owner: "acme" });
    const res = await fetch(`${base}/api/tasks/${taskId}/wait?timeoutMs=soon`);
    expect(res.status).toBe(400);
    expect((await errorOf(res)).code).toBe("invalid_timeout");
  });
});

describe("GET /api/tasks/wait", () => {
  const waitFor = (query: string) => fetch(`${base}/api/tasks/wait${query}`);
  const taskOf = async (res: Response) => ((await res.json()) as { task: TaskState }).task;

  test("returns a matching pending task without waiting", async () => {
    await dispatched({ owner: "other" });
    const taskId = await dispatched({ owner: "acme" });

    const res = await waitFor("?owner=acme&strict=owner&timeoutMs=10000");
    expect(res.status).toBe(200);
    expect((await taskOf(res)).taskId).toBe(taskId);
  });

  test("resolves with a task dispatched while the poll is open", async () => {
    const response = waitFor("?timeoutMs=10000");
    const taskId = await dispatched({ owner: "acme" });

    expect((await taskOf(await response)).taskId).toBe(taskId);
  });

  test("times out with 204 while the only task is already claimed", async () => {
    const taskId = await dispatched({ owner: "acme" });
    await claimed({ taskId });

    expect((await waitFor("?timeoutMs=50")).status).toBe(204);
  });
});

describe("completion endpoints", () => {
  test("rejects data that fails the outcome schema, then accepts the retry", async () => {
    const taskId = await dispatched({ owner: "acme" });

    const invalid = await post(`/api/tasks/${taskId}/success`, { data: {} });
    expect(invalid.status).toBe(400);
    const error = await errorOf(invalid);
    expect(error.code).toBe("invalid_completion_data");
    expect(error.details![0]!.path).toEqual(["sha"]);
    // The rejection left the task open, which is what makes the retry possible.
    expect(taskBoard.get(taskId)!.status).toBe("pending");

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

  test("reports orphaned when the task's pipeline instance is no longer live", async () => {
    const taskId = await dispatched({ owner: "acme" }, "01900000-0000-7000-8000-000000000000");

    const res = await post(`/api/tasks/${taskId}/success`, { data: { sha: "abc123" } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ orphaned: true });
  });

  test("reports not orphaned when the instance is still running", async () => {
    const taskId = await dispatched({ owner: "acme" }, await livePipelineId());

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

  test("returns folded snapshots in dispatch order", async () => {
    const first = await dispatched({ owner: "acme", branch: "main" });
    const second = await dispatched({ owner: "other" });
    await claimed({ taskId: first });

    const tasks = await list();
    expect(tasks.map((t) => t.taskId)).toEqual([first, second]);
    expect(tasks[0]!.status).toBe("running");
    expect(tasks[0]!.input).toEqual({ owner: "acme", branch: "main" });
    expect(tasks[1]!.status).toBe("pending");
  });

  test("matches leniently by default and strictly for the fields `strict` names", async () => {
    const withBranch = await dispatched({ owner: "acme", branch: "main" });
    const withoutBranch = await dispatched({ owner: "acme" });
    await dispatched({ owner: "acme", branch: "other" });

    expect((await list("?branch=main")).map((t) => t.taskId)).toEqual([
      withBranch,
      withoutBranch,
    ]);
    expect((await list("?branch=main&strict=branch")).map((t) => t.taskId)).toEqual([
      withBranch,
    ]);
  });

  test("lists a pending ask alongside ordinary tasks, filtered by its parent", async () => {
    const taskId = await dispatched({ owner: "acme" });
    const askId = await askedOn(taskId, { base: "which base branch?" });

    expect((await list()).map((t) => t.taskId)).toEqual([taskId, askId]);

    const open = await list(`?type=${ASK_TASK_TYPE}&parentTaskId=${taskId}&strict=parentTaskId`);
    expect(open.map((t) => t.taskId)).toEqual([askId]);
    expect(open[0]!.input).toEqual({ parentTaskId: taskId, questions: { base: "which base branch?" } });
  });

  test("filters by task type", async () => {
    const taskId = await dispatched({ owner: "acme" });
    await askedOn(taskId, { base: "which base branch?" });

    expect((await list("?type=rebase")).map((t) => t.taskId)).toEqual([taskId]);
  });
});
