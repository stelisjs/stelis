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
import { BOT_SESSION_RUN_TYPE, WORKFLOW_STEP_RUN_TYPE } from "../../stelisRuns.js";
import { RunBoard, type RunState } from "../run-board.js";
import { RunService } from "../run-service.js";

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
let runBoard: RunBoard;
let runService: RunService;
let workflowRouter: WorkflowRouter;
let server: StelisServer;
let base: string;
let counter = 0;
// Each step's `result` schema, as the step host registers it while the run is open.
let stepSchemas: Map<string, z.ZodObject>;

beforeEach(async () => {
  schema = `test_runs_${process.pid}_${counter++}`;
  await pool.query(`drop schema if exists "${schema}" cascade`);
  const store = new EventStore(pool, { schema });
  await store.ensureSchema();
  log = new EventLog({ store, registry });
  runBoard = new RunBoard({ log });
  await runBoard.start();
  workflowRouter = new WorkflowRouter({
    log,
    workflows: [watched],
    executor: { run: () => Promise.reject(new Error("no steps here")) },
  });
  await workflowRouter.start();
  stepSchemas = new Map();
  runService = new RunService({
    log,
    runBoard,
    successSchemaOf: (runId) => stepSchemas.get(runId),
  });
  server = createStelisServer({
    log,
    events: registry,
    workflowRouter,
    runService,
  });
  base = `http://127.0.0.1:${await server.listen(0)}`;
});

afterEach(async () => {
  await workflowRouter.stop();
  runBoard.stop();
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
  options: { workflowId?: string; runType?: string; input?: Record<string, unknown> } = {},
): Promise<string> {
  const runId = uuidv7();
  const runType = options.runType ?? WORKFLOW_STEP_RUN_TYPE;
  if (runType === WORKFLOW_STEP_RUN_TYPE) stepSchemas.set(runId, z.object({ sha: z.string() }));
  await log.append(
    RunStarted.create({
      runId,
      runType,
      input: options.input ?? { workflow: "rebase", command: "git rebase main" },
    }),
    { origin: "test", runId, workflowId: options.workflowId },
  );
  await until(() => runBoard.get(runId) !== undefined, `run ${runId} to fold`);
  return runId;
}

async function polling(
  runId: string,
  query = "?timeoutMs=10000",
): Promise<{ response: Promise<Response> }> {
  const before = runService.waiterCount;
  const response = fetch(`${base}/api/runs/${runId}/wait${query}`);
  await until(() => runService.waiterCount > before, "the long poll to register");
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
  const runId = await started();
  const response = await post(`/api/runs/${runId}/ask`, { questions: { base: "Which base?" } });
  expect(response.status).toBe(404);
});

describe("GET /api/runs/:id/wait", () => {
  test("times out with 204 and picks up a later completion on the next poll", async () => {
    const runId = await started();

    const timedOut = await fetch(`${base}/api/runs/${runId}/wait?timeoutMs=30`);
    expect(timedOut.status).toBe(204);

    const { response: waiting } = await polling(runId);
    await post(`/api/runs/${runId}/success`, { data: { sha: "abc123" } });

    const waited = await waiting;
    expect(waited.status).toBe(200);
    expect(await waited.json()).toEqual({ status: "succeeded", data: { sha: "abc123" } });
  });

  test("returns the outcome of an already-completed run without waiting", async () => {
    const runId = await started();
    await post(`/api/runs/${runId}/fail`, { data: { reason: "no upstream" } });

    const res = await fetch(`${base}/api/runs/${runId}/wait?timeoutMs=10000`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "failed", data: { reason: "no upstream" } });
  });

  test("releases the waiter when the client disconnects", async () => {
    const runId = await started();

    const controller = new AbortController();
    void fetch(`${base}/api/runs/${runId}/wait?timeoutMs=10000`, {
      signal: controller.signal,
    }).catch(() => {});
    await until(() => runService.waiterCount === 1, "the long poll to register");

    controller.abort();
    await until(() => runService.waiterCount === 0, "the waiter to be released");
  });

  test("is a 404 for an unknown run", async () => {
    const res = await fetch(`${base}/api/runs/nope/wait?timeoutMs=10000`);
    expect(res.status).toBe(404);
    expect((await errorOf(res)).code).toBe("unknown_run");
  });

  test("rejects an unparseable timeout rather than picking one", async () => {
    const runId = await started();
    const res = await fetch(`${base}/api/runs/${runId}/wait?timeoutMs=soon`);
    expect(res.status).toBe(400);
    expect((await errorOf(res)).code).toBe("invalid_timeout");
  });
});

describe("completion endpoints", () => {
  test("rejects data that fails the outcome schema, then accepts the retry", async () => {
    const runId = await started();

    const invalid = await post(`/api/runs/${runId}/success`, { data: {} });
    expect(invalid.status).toBe(400);
    const error = await errorOf(invalid);
    expect(error.code).toBe("invalid_completion_data");
    expect(error.details![0]!.path).toEqual(["sha"]);
    // The rejection left the run open, which is what makes the retry possible.
    expect(runBoard.get(runId)!.status).toBe("running");

    const retried = await post(`/api/runs/${runId}/success`, { data: { sha: "abc123" } });
    expect(retried.status).toBe(200);

    const again = await post(`/api/runs/${runId}/success`, { data: { sha: "abc123" } });
    expect(again.status).toBe(409);
    expect((await errorOf(again)).code).toBe("run_already_terminal");
  });

  test("is a 404 for an unknown run", async () => {
    const res = await post("/api/runs/nope/success", { data: {} });
    expect(res.status).toBe(404);
    expect((await errorOf(res)).code).toBe("unknown_run");
  });

  test("reports orphaned when the run's workflow instance is no longer live", async () => {
    const runId = await started({ workflowId: "01900000-0000-7000-8000-000000000000" });

    const res = await post(`/api/runs/${runId}/success`, { data: { sha: "abc123" } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ orphaned: true });
  });

  test("reports not orphaned when the instance is still running", async () => {
    const runId = await started({ workflowId: await liveWorkflowId() });

    const res = await post(`/api/runs/${runId}/fail`, { data: { reason: "no upstream" } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ orphaned: false });
  });
});

describe("GET /api/runs", () => {
  const list = async (query = ""): Promise<RunState[]> => {
    const res = await fetch(`${base}/api/runs${query}`);
    expect(res.status).toBe(200);
    return ((await res.json()) as { runs: RunState[] }).runs;
  };

  test("returns folded snapshots in start order", async () => {
    const first = await started({ input: { workflow: "rebase", command: "true" } });
    const second = await started();
    await post(`/api/runs/${first}/success`, { data: { sha: "abc123" } });
    await until(() => runBoard.get(first)!.status === "succeeded", "the completion to fold");

    const runs = await list();
    expect(runs.map((t) => t.runId)).toEqual([first, second]);
    expect(runs[0]!.status).toBe("succeeded");
    expect(runs[0]!.input).toEqual({ workflow: "rebase", command: "true" });
    expect(runs[1]!.status).toBe("running");
  });

  test("filters by run type", async () => {
    const step = await started();
    await started({ runType: BOT_SESSION_RUN_TYPE, input: { bot: "b", chatId: "c" } });

    expect((await list(`?type=${WORKFLOW_STEP_RUN_TYPE}`)).map((t) => t.runId)).toEqual([step]);
  });
});
