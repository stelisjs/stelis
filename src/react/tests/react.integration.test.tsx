// @vitest-environment happy-dom

// The fixture app against a real server: real SSE frames off a real log, real
// appends, real validation failures. Everything the unit tests fake.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { Pool } from "pg";
import { z } from "zod";
import { CheckpointService } from "../../checkpoints/checkpoint-service.js";
import { buildEventRegistry, event, type Envelope } from "../../event-store/event.js";
import { EventLog } from "../../event-store/event-log.js";
import { EventStore } from "../../event-store/event-store.js";
import { orchidEvents } from "../../orchidEvents.js";
import { PipelineRouter } from "../../pipelines/pipeline-router.js";
import {
  bindTasks,
  buildTaskRegistry,
  installRuntime,
  uninstallRuntime,
} from "../../pipelines/runtime.js";
import { createOrchidServer, type OrchidServer } from "../../server/server.js";
import { TaskBoard } from "../../tasks/task-board.js";
import { TaskService } from "../../tasks/task-service.js";
import { task } from "../../tasks/task.js";
import { SSE_CAUGHT_UP } from "../../utils/sse.js";
import { App, ITEM_ADDED } from "../../../test/fixtures/react-app/App.tsx";
import { FetchEventSource } from "../../../test/helpers/fetch-event-source.js";
import { click, mount, waitFor, type Mounted } from "../../../test/helpers/react.js";
import { OrchidClient, OrchidError } from "../client.js";

const connectionString =
  process.env.DATABASE_URL ?? "postgres://orchid:orchid@localhost:5432/orchid";

const pool = new Pool({ connectionString });
const tmp = join(tmpdir(), "orchid-react-");

const ItemAdded = event(ITEM_ADDED, z.object({ name: z.string() }));
const Renamed = event("Renamed", z.object({ name: z.string(), to: z.string() }));
const RenameFailed = event("RenameFailed", z.object({ name: z.string(), reason: z.string() }));

const rename = task({
  input: z.object({ name: z.string() }),
  onSuccess: Renamed,
  onFail: RenameFailed,
  prompt: ({ input }) => `Rename ${input.name}.`,
});

const registry = buildEventRegistry({ ...orchidEvents, ItemAdded, Renamed, RenameFailed });
const taskRegistry = buildTaskRegistry({ rename });
const tasks = bindTasks({ rename }, { origin: "test" });

let schema: string;
let log: EventLog;
let taskBoard: TaskBoard;
let pipelineRouter: PipelineRouter;
let server: OrchidServer;
let base: string;
let counter = 0;
let mounted: Mounted | undefined;
let client: OrchidClient | undefined;

let restoreEventSource: () => void;

beforeAll(() => {
  restoreEventSource = FetchEventSource.install();
  // The server is on a port of its own, which happy-dom's fetch treats as a
  // cross-origin request and refuses without the CORS exchange a browser would
  // make. A real UI is cross-origin too, and the API allows loopback origins for
  // exactly that reason; here there is no browser to run the exchange.
  const happyDom = (globalThis as { happyDOM?: { settings: { fetch: { disableSameOriginPolicy: boolean } } } })
    .happyDOM;
  if (happyDom !== undefined) happyDom.settings.fetch.disableSameOriginPolicy = true;
});

afterAll(() => {
  restoreEventSource();
});

beforeEach(async () => {
  schema = `test_react_${process.pid}_${counter++}`;
  await pool.query(`drop schema if exists "${schema}" cascade`);
  const store = new EventStore(pool, { schema });
  await store.ensureSchema();
  log = new EventLog({ store, registry });
  taskBoard = new TaskBoard({ log });
  await taskBoard.start();
  pipelineRouter = new PipelineRouter({ log, pipelines: [] });
  await pipelineRouter.start();
  installRuntime({ log, registry: taskRegistry });
  server = createOrchidServer({
    log,
    events: registry,
    pipelineRouter,
    taskService: new TaskService({ log, taskBoard, taskRegistry }),
    checkpoints: new CheckpointService({ log, taskBoard, projectRoot: mkdtempSync(tmp) }),
    heartbeatMs: 50,
  });
  base = `http://127.0.0.1:${await server.listen(0)}`;
});

afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  client?.close();
  client = undefined;
  uninstallRuntime();
  pipelineRouter.stop();
  taskBoard.stop();
  await server.close();
  await pool.query(`drop schema if exists "${schema}" cascade`);
});

afterAll(async () => {
  await pool.end();
});

const added = (name: string) => log.append(ItemAdded.create({ name }), { origin: "test" });

function items(node: Mounted): string[] {
  return [...node.container.querySelectorAll('[data-testid="items"] li')].map(
    (li) => li.textContent ?? "",
  );
}

// Every non-empty SSE line the stream produces before the caught-up marker,
// which is where a resumed stream stops having anything more to say.
async function readFrames(
  response: Response,
  controller: AbortController,
): Promise<string[]> {
  const lines: string[] = [];
  const decoder = new TextDecoder();
  const reader = response.body!.getReader();
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      lines.push(...decoder.decode(value).split("\n").filter((line) => line !== ""));
      if (lines.includes(`event: ${SSE_CAUGHT_UP}`)) break;
    }
  } finally {
    controller.abort();
  }
  return lines;
}

// The events the log holds, for asserting what the UI wrote.
async function logged(): Promise<Envelope[]> {
  const collected: Envelope[] = [];
  for await (const envelope of log.read()) collected.push(envelope);
  return collected;
}

test("the fixture app renders history, then live events, then its own", async () => {
  await added("first");
  await added("second");

  mounted = await mount(<App url={base} />);
  // Until the server says it has caught up, the app shows a loading state
  // rather than a list that is only briefly wrong.
  expect(mounted.container.textContent).toBe("Loading…");

  await waitFor(() => items(mounted!).length === 2);
  expect(items(mounted)).toEqual(["first", "second"]);

  // Live: an append by anyone else reaches the open stream.
  await added("third");
  await waitFor(() => items(mounted!).length === 3);
  expect(items(mounted)).toEqual(["first", "second", "third"]);

  // The write path, through the app's own button.
  await click(mounted.container.querySelector("button"));
  await waitFor(() => items(mounted!).length === 4);
  expect(items(mounted)).toEqual(["first", "second", "third", "from ui"]);

  const emitted = (await logged()).at(-1)!;
  expect(emitted.type).toBe(ITEM_ADDED);
  expect(emitted.origin).toBe("ui:items");
});

test("an emit the registry rejects comes back with the server's zod issues", async () => {
  client = new OrchidClient({ url: base, app: "items" });

  const rejection = await client
    .emit({ type: ITEM_ADDED, payload: { name: 42 } })
    .then(() => undefined, (err: unknown) => err);

  expect(rejection).toBeInstanceOf(OrchidError);
  const err = rejection as OrchidError;
  expect(err.status).toBe(400);
  expect(err.code).toBe("invalid_payload");
  expect(err.details).toMatchObject([{ path: ["name"] }]);
  expect(await logged()).toHaveLength(0);
});

test("succeed completes a real task and the projection sees the outcome", async () => {
  const { taskId } = (await tasks.rename({ name: "first" })) as { taskId: string };
  await waitFor(() => taskBoard.get(taskId) !== undefined);

  client = new OrchidClient({ url: base, app: "items" });
  expect(await client.succeed(taskId, { to: "second" })).toEqual({ orphaned: false });

  const events = await logged();
  expect(events.map((e) => e.type)).toContain("Renamed");
  expect(events.at(-1)!.payload).toEqual({ name: "first", to: "second" });
  expect(taskBoard.get(taskId)?.status).toBe("succeeded");
});

test("a projection mounted after catch-up still folds the whole log", async () => {
  await added("first");

  mounted = await mount(<App url={base} />);
  await waitFor(() => items(mounted!).length === 1);

  const second = await mount(<App url={base} />);
  try {
    await waitFor(() => items(second).length === 1);
    expect(items(second)).toEqual(["first"]);
  } finally {
    await second.unmount();
  }
});

// What the browser sends when it reconnects a dropped stream. The client folds no
// duplicate because the server replays none — the half of reconnect resume that
// does not live in the client.
test("a stream resumed with Last-Event-ID replays nothing already seen", async () => {
  await added("first");
  await added("second");

  const controller = new AbortController();
  const response = await fetch(`${base}/api/events/stream`, {
    headers: { "last-event-id": "2" },
    signal: controller.signal,
  });
  const frames = await readFrames(response, controller);

  // Only an event frame carries an `id:` — the marker itself does not.
  expect(frames.filter((frame) => frame.startsWith("id:"))).toEqual([]);
  expect(frames).toContain(`event: ${SSE_CAUGHT_UP}`);
});
