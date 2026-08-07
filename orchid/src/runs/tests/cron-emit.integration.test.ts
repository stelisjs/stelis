// A cron script's events on its run's own thread: a real tick, a real PTY, a
// real script calling `emit` against a real server, and what the log has when it
// is over. Nothing here is stubbed — the chain runs host to script to append.

import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test } from "vitest";
import { Pool } from "pg";
import { z } from "zod";
import { buildEventRegistry, event, type Envelope } from "../../event-store/event.js";
import { EventLog } from "../../event-store/event-log.js";
import { EventStore } from "../../event-store/event-store.js";
import { orchidEvents, TaskClaimed, TaskDispatched, TaskFailed, TaskSucceeded } from "../../orchidEvents.js";
import { createOrchidServer, type OrchidServer } from "../../server/server.js";
import { PipelineRouter } from "../../tasks/pipeline-router.js";
import { buildTaskRegistry } from "../../tasks/runtime.js";
import { TaskBoard } from "../../tasks/task-board.js";
import { TaskService } from "../../tasks/task-service.js";
import { CronHost, cronOrigin, CRON_DISPATCH_ORIGIN } from "../cron-host.js";

const connectionString =
  process.env.DATABASE_URL ?? "postgres://orchid:orchid@localhost:5432/orchid";

const pool = new Pool({ connectionString });

// A temporary directory outside the repo cannot resolve `event-orchid` by name.
const packageEntry = fileURLToPath(new URL("../../../dist/index.js", import.meta.url));

// Never fires on its own: every January 1st. Runs come from `trigger`.
const NEVER_SOON = "0 0 1 1 *";

// `.mjs`: a bare directory has no package.json to make a `.ts` file a module.
const SCRIPT = "sync.mjs";

const Synced = event("Synced", z.object({ issues: z.number() }));
const Noted = event("Noted", z.object({ line: z.string() }));
const registry = buildEventRegistry({ ...orchidEvents, Synced, Noted });

let schema: string;
let log: EventLog;
let taskBoard: TaskBoard;
let pipelineRouter: PipelineRouter;
let server: OrchidServer;
let host: CronHost | undefined;
let dir: string;
let counter = 0;

beforeEach(async () => {
  schema = `test_cron_emit_${process.pid}_${counter++}`;
  await pool.query(`drop schema if exists "${schema}" cascade`);
  const store = new EventStore(pool, { schema });
  await store.ensureSchema();
  log = new EventLog({ store, registry });
  taskBoard = new TaskBoard({ log });
  await taskBoard.start();
  pipelineRouter = new PipelineRouter({ log, pipelines: [] });
  await pipelineRouter.start();
  server = createOrchidServer({
    log,
    events: registry,
    pipelineRouter,
    taskService: new TaskService({ log, taskBoard, taskRegistry: buildTaskRegistry() }),
  });
  const port = await server.listen(0);
  dir = mkdtempSync(join(tmpdir(), "orchid-cron-emit-"));

  // The lifecycle a cron run leaves behind, as `orchid start` records it.
  host = new CronHost({
    entries: { sync: { cron: NEVER_SOON, script: SCRIPT } },
    projectRoot: dir,
    taskBoard,
    runLog: {
      dispatched: async ({ taskId, taskType }) => {
        const [dispatched] = await log.append(
          TaskDispatched.create({ taskId, taskType, input: {} }),
          { origin: CRON_DISPATCH_ORIGIN, taskId },
        );
        return dispatched!.correlationId;
      },
      claimed: async ({ taskId }, correlationId) => {
        await log.append(TaskClaimed.create({ taskId }), {
          origin: cronOrigin(taskId),
          taskId,
          correlationId,
        });
      },
      succeeded: async ({ taskId }, correlationId, data) => {
        await log.append(TaskSucceeded.create({ taskId, data }), {
          origin: cronOrigin(taskId),
          taskId,
          correlationId,
        });
      },
      failed: async ({ taskId }, correlationId, data) => {
        await log.append(TaskFailed.create({ taskId, data }), {
          origin: cronOrigin(taskId),
          taskId,
          correlationId,
        });
      },
    },
    killTimeoutMs: 500,
  });
  await host.start(`http://127.0.0.1:${port}`);
});

afterEach(async () => {
  await host?.stop();
  host = undefined;
  pipelineRouter.stop();
  taskBoard.stop();
  await server.close();
  await pool.query(`drop schema if exists "${schema}" cascade`);
});

// Written where the entry already points. A module, so `body` may await.
function scriptBody(body: string): void {
  writeFileSync(
    join(dir, SCRIPT),
    `import { emit, emitAll } from ${JSON.stringify(packageEntry)};\n${body}`,
  );
}

async function history(): Promise<Envelope[]> {
  const events: Envelope[] = [];
  for await (const e of log.read()) events.push(e);
  return events;
}

const appended = async (type: string) => (await history()).filter((e) => e.type === type);

test("a script's events belong to the run that spawned it", async () => {
  scriptBody(`await emit({ type: "Synced", payload: { issues: 4 } });\n`);

  await host!.trigger("sync");

  const stored = await history();
  const [dispatched] = stored;
  const [synced] = await appended("Synced");
  expect(stored.map((e) => e.type)).toEqual([
    "orchid.TaskDispatched",
    "orchid.TaskClaimed",
    "Synced",
    "orchid.TaskSucceeded",
  ]);
  expect(synced).toMatchObject({
    taskId: dispatched!.taskId,
    correlationId: dispatched!.correlationId,
    origin: `script:${SCRIPT}`,
  });
  expect(new Set(stored.map((e) => e.correlationId)).size).toBe(1);
});

test("a batch attributes every event to the run and keeps its own causation chain", async () => {
  scriptBody(
    `await emitAll([\n` +
      `  { type: "Synced", payload: { issues: 2 } },\n` +
      `  { type: "Noted", payload: { line: "two issues" } },\n` +
      `]);\n`,
  );

  await host!.trigger("sync");

  const stored = await history();
  const [dispatched] = stored;
  const [synced] = await appended("Synced");
  const [noted] = await appended("Noted");
  expect(synced!.taskId).toBe(dispatched!.taskId);
  expect(noted!.taskId).toBe(dispatched!.taskId);
  expect(noted!.causationId).toBe(synced!.id);
  expect(new Set(stored.map((e) => e.correlationId)).size).toBe(1);
});

test("`{ run: null }` appends a story of its own", async () => {
  scriptBody(`await emit({ type: "Synced", payload: { issues: 1 } }, { run: null });\n`);

  await host!.trigger("sync");

  const [dispatched] = await history();
  const [synced] = await appended("Synced");
  expect(synced!.taskId).toBeUndefined();
  expect(synced!.correlationId).not.toBe(dispatched!.correlationId);
  expect(synced!.correlationId).toBe(synced!.id);
});

test("a failing script's account of the failure is attached to the run it failed", async () => {
  scriptBody(
    `await emit({ type: "Noted", payload: { line: "the tracker refused the token" } });\n` +
      `process.exit(2);\n`,
  );

  await host!.trigger("sync");

  const stored = await history();
  const [dispatched] = stored;
  const [noted] = await appended("Noted");
  const [failed] = await appended("orchid.TaskFailed");
  expect(noted!.taskId).toBe(dispatched!.taskId);
  expect(noted!.correlationId).toBe(failed!.correlationId);
  expect(failed!.payload).toMatchObject({ data: { exitCode: 2 } });
});
