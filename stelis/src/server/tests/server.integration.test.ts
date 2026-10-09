import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Pool } from "pg";
import { z } from "zod";
import { buildEventRegistry, event, type Envelope } from "../../event-store/event.js";
import { buildCommandRegistry, command, type CommandOutcome } from "../../event-store/command.js";
import { EventStore } from "../../event-store/event-store.js";
import { EventLog } from "../../event-store/event-log.js";
import { WorkflowRouter, type WorkflowInstance } from "../../tasks/workflow-router.js";
import { defineHandler, defineWorkflow } from "../../tasks/workflow.js";
import { TaskLogStore } from "../../logs/task-log-store.js";
import { createStelisServer, type StelisServer } from "../server.js";
import { RunStarted, RunSucceeded, stelisEvents } from "../../stelisEvents.js";
import { BOT_SESSION_TASK_TYPE, WORKFLOW_STEP_TASK_TYPE } from "../../stelisTasks.js";
import { TaskBoard } from "../../tasks/task-board.js";
import { TaskService } from "../../tasks/task-service.js";
import { SSE_CAUGHT_UP } from "../../client/sse.js";
import { emitAll, readLastEvent } from "../../client/stelis-api.js";

const connectionString =
  process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis";

const pool = new Pool({ connectionString });

const Counted = event("Counted", z.object({ n: z.number() }));
const Started = event("Started", z.object({}));
const Keyed = event("Keyed", z.object({ key: z.string() }));
// The append registry the server sees: user events plus Stelis's own.
const registry = buildEventRegistry({ ...stelisEvents, Counted, Started, Keyed });
const Summarize = command("Summarize", z.object({ n: z.number() }));
// Handled by a handler that folds `Counted` and refuses a count already announced.
const Count = command("Count", z.object({ n: z.number() }));
// Handled by a handler that never returns.
const Stall = command("Stall", z.object({}));
const commands = buildCommandRegistry({ Summarize, Count, Stall });

const counting = defineHandler({
  trigger: Count,
  handler: async (sent, { fold, emit }) => {
    const seen = await fold(
      (ns: number[], e) => (Counted.is(e) ? [...ns, e.payload.n] : ns),
      [] as number[],
    );
    if (seen.includes(sent.payload.n)) throw new Error(`${sent.payload.n} already counted`);
    await emit(Counted.create({ n: sent.payload.n }));
  },
});

const staller = defineHandler({
  trigger: Stall,
  handler: (_, { signal }) =>
    new Promise<void>((resolve) => {
      signal.addEventListener("abort", () => resolve(), { once: true });
    }),
});

// Stays running until the process stops it, so an instance shows up in
// `GET /api/workflows` as "running" the way a pipeline's machine state did.
const watched = defineWorkflow({
  name: "watched",
  trigger: Started,
  handler: (_, { signal }) =>
    new Promise<void>((resolve) => {
      signal.addEventListener("abort", () => resolve(), { once: true });
    }),
});

// Handles `Summarize` by announcing a count, so the chain from command to event
// can be read back.
const summarizer = defineWorkflow({
  name: "summarizer",
  trigger: Summarize,
  handler: async (sent, { emit }) => {
    await emit(Counted.create({ n: sent.payload.n }));
  },
});

let schema: string;
let log: EventLog;
let workflowRouter: WorkflowRouter;
let taskBoard: TaskBoard;
let server: StelisServer;
let base: string;
let counter = 0;
const openStreams: AbortController[] = [];

beforeEach(async () => {
  schema = `test_srv_${process.pid}_${counter++}`;
  await pool.query(`drop schema if exists "${schema}" cascade`);
  const store = new EventStore(pool, { schema });
  await store.ensureSchema();
  log = new EventLog({ store, registry, commands });
  workflowRouter = new WorkflowRouter({
    log,
    workflows: [summarizer, watched],
    handlers: [counting, staller],
    executor: { run: () => Promise.reject(new Error("no steps here")) },
  });
  await workflowRouter.start();
  taskBoard = new TaskBoard({ log });
  await taskBoard.start();
  server = createStelisServer({
    log,
    events: registry,
    commands,
    workflowRouter,
    taskService: new TaskService({ log, taskBoard }),
    heartbeatMs: 20,
  });
  base = `http://127.0.0.1:${await server.listen(0)}`;
});

afterEach(async () => {
  for (const controller of openStreams) controller.abort();
  openStreams.length = 0;
  await workflowRouter.stop();
  taskBoard.stop();
  await server.close();
  await pool.query(`drop schema if exists "${schema}" cascade`);
});

afterAll(async () => {
  await pool.end();
});

function post(body: unknown): Promise<Response> {
  return fetch(`${base}/api/events`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function history(): Promise<Envelope[]> {
  const events: Envelope[] = [];
  for await (const e of log.read()) events.push(e);
  return events;
}

interface Frame {
  id: number;
  event: Envelope;
}

// Parses the SSE byte stream into frames, skipping heartbeat comments. Driven by
// `next()` rather than `for await` so a partial read leaves the stream open.
async function* frames(res: Response): AsyncGenerator<Frame> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    let boundary = buffer.indexOf("\n\n");
    while (boundary !== -1) {
      const lines = buffer.slice(0, boundary).split("\n");
      buffer = buffer.slice(boundary + 2);
      const data = lines.find((line) => line.startsWith("data: "));
      const id = lines.find((line) => line.startsWith("id: "));
      if (data && id) {
        yield { id: Number(id.slice(4)), event: JSON.parse(data.slice(6)) as Envelope };
      }
      boundary = buffer.indexOf("\n\n");
    }
  }
}

async function take(iter: AsyncGenerator<Frame>, n: number): Promise<Frame[]> {
  const out: Frame[] = [];
  for (let i = 0; i < n; i++) {
    const { value, done } = await iter.next();
    if (done) break;
    out.push(value);
  }
  return out;
}

async function openStream(headers: Record<string, string> = {}, query = ""): Promise<Response> {
  const controller = new AbortController();
  openStreams.push(controller);
  return fetch(`${base}/api/events/stream${query}`, { headers, signal: controller.signal });
}

async function until(predicate: () => boolean, what: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`timed out waiting for ${what}`);
}

// The router routes off the live bus, so an instance appears a few ticks after
// the append that triggered it.
async function workflows(
  until: (list: WorkflowInstance[]) => boolean,
): Promise<WorkflowInstance[]> {
  for (let attempt = 0; attempt < 50; attempt++) {
    const res = await fetch(`${base}/api/workflows`);
    const body = (await res.json()) as { workflows: WorkflowInstance[] };
    if (until(body.workflows)) return body.workflows;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("workflows snapshot never satisfied the condition");
}

describe("GET /api/health", () => {
  test("reports ok and the package version", async () => {
    const res = await fetch(`${base}/api/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, version: expect.any(String) });
  });
});

// A UI is served on its own port, so it reaches the API cross-origin. Only a
// loopback origin may: a page on the open web must not be able to read the log of
// whatever stelis the developer happens to be running.
describe("cross-origin access", () => {
  test("answers a UI's preflight and names its origin on the response", async () => {
    const origin = "http://localhost:1236";
    const preflight = await fetch(`${base}/api/events`, {
      method: "OPTIONS",
      headers: {
        origin,
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type",
      },
    });

    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe(origin);
    expect(preflight.headers.get("access-control-allow-headers")).toContain("content-type");
    expect(preflight.headers.get("access-control-allow-methods")).toContain("PUT");

    const stream = await fetch(`${base}/api/events/stream`, { headers: { origin } });
    expect(stream.headers.get("access-control-allow-origin")).toBe(origin);
    await stream.body?.cancel();
  });

  test("tells a browser nothing about an origin that is not loopback", async () => {
    const origin = "https://evil.example";
    const preflight = await fetch(`${base}/api/events`, {
      method: "OPTIONS",
      headers: { origin, "access-control-request-method": "POST" },
    });

    expect(preflight.headers.get("access-control-allow-origin")).toBeNull();
    expect(preflight.status).toBe(404);

    const res = await fetch(`${base}/api/health`, { headers: { origin } });
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  test("refuses a write from a foreign origin outright", async () => {
    // A multipart upload is a simple request: no preflight to withhold, so the
    // browser sends it. The page cannot read the answer either way. What has to
    // be refused is the write.
    const res = await fetch(`${base}/api/tasks/t-1/success`, {
      method: "POST",
      headers: { origin: "https://evil.example", "content-type": "multipart/form-data" },
      body: "",
    });

    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("foreign_origin");
  });
});

describe("POST /api/events", () => {
  test("appends a registered event with the default origin", async () => {
    const res = await post({ type: "Counted", payload: { n: 1 } });
    expect(res.status).toBe(200);

    const envelope = (await res.json()) as Envelope;
    expect(envelope.position).toBe(1);

    const stored = await history();
    expect(stored).toHaveLength(1);
    expect(stored[0]!.id).toBe(envelope.id);
    expect(stored[0]!.payload).toEqual({ n: 1 });
    expect(stored[0]!.origin).toBe("http");
  });

  test("records the origin the body names", async () => {
    await post({ type: "Counted", payload: { n: 1 }, origin: "ui:issues" });
    const stored = await history();
    expect(stored[0]!.origin).toBe("ui:issues");
  });

  test("rejects an origin that claims to be a workflow", async () => {
    const res = await post({ type: "Counted", payload: { n: 1 }, origin: "workflow:summarizer" });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("reserved_origin");
    expect(await history()).toHaveLength(0);
  });

  test("threads the run the body names through to the envelope", async () => {
    await post({
      type: "Counted",
      payload: { n: 1 },
      origin: "script:sync.ts",
      taskId: "t-1",
      correlationId: "c-1",
    });

    const [stored] = await history();
    expect(stored).toMatchObject({ taskId: "t-1", correlationId: "c-1" });
  });

  test("a workflow id on the body reaches no envelope", async () => {
    await post({ type: "Counted", payload: { n: 1 }, workflowId: "w-1" });

    const [stored] = await history();
    expect(stored!.workflowId).toBeUndefined();
  });

  test("a body naming no run opens a story of its own", async () => {
    const res = await post({ type: "Counted", payload: { n: 1 } });
    const envelope = (await res.json()) as Envelope;

    expect(envelope.taskId).toBeUndefined();
    expect(envelope.workflowId).toBeUndefined();
    expect(envelope.correlationId).toBe(envelope.id);
  });

  test("rejects an unregistered type", async () => {
    const res = await post({ type: "Nope", payload: {} });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("unknown_event_type");
    expect(await history()).toHaveLength(0);
  });

  test("rejects an invalid payload with the zod issues", async () => {
    const res = await post({ type: "Counted", payload: { n: "one" } });
    expect(res.status).toBe(400);
    const body = (await res.json()) as {
      error: { code: string; details: { path: string[] }[] };
    };
    expect(body.error.code).toBe("invalid_payload");
    expect(body.error.details[0]!.path).toEqual(["n"]);
    expect(await history()).toHaveLength(0);
  });

  test("rejects a system event even though it is registered", async () => {
    expect(registry.has("stelis.RunSucceeded")).toBe(true);

    const res = await post({
      type: "stelis.RunSucceeded",
      payload: { taskId: "t1", data: {} },
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("reserved_event_type");
    expect(await history()).toHaveLength(0);
  });

  test("rejects an oversized body", async () => {
    const res = await post({ type: "Counted", payload: { n: 1, pad: "x".repeat(2_000_000) } });
    expect(res.status).toBe(413);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("body_too_large");
  });

  test("rejects a malformed body", async () => {
    const res = await fetch(`${base}/api/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{ not json",
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("invalid_json");
  });

  describe("a batch", () => {
    test("appends as one fact: adjacent positions, one story, in the order sent", async () => {
      const res = await post([
        { type: "Started", payload: {} },
        { type: "Counted", payload: { n: 1 } },
      ]);
      expect(res.status).toBe(200);

      const envelopes = (await res.json()) as Envelope[];
      expect(envelopes.map((e) => e.type)).toEqual(["Started", "Counted"]);
      expect(envelopes.map((e) => e.position)).toEqual([1, 2]);
      expect(envelopes[1]!.causationId).toBe(envelopes[0]!.id);
      expect(envelopes[1]!.correlationId).toBe(envelopes[0]!.correlationId);

      const stored = await history();
      expect(stored.map((e) => e.id)).toEqual(envelopes.map((e) => e.id));
      expect(stored.map((e) => e.origin)).toEqual(["http", "http"]);
    });

    test("records the origin its events name", async () => {
      await post([
        { type: "Started", payload: {}, origin: "script:sync.ts" },
        { type: "Counted", payload: { n: 1 }, origin: "script:sync.ts" },
      ]);

      const stored = await history();
      expect(stored.map((e) => e.origin)).toEqual(["script:sync.ts", "script:sync.ts"]);
    });

    test("refuses two origins in one append", async () => {
      const res = await post([
        { type: "Started", payload: {}, origin: "script:sync.ts" },
        { type: "Counted", payload: { n: 1 }, origin: "ui:issues" },
      ]);
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: { code: string } };
      expect(body.error.code).toBe("mixed_origins");
      expect(await history()).toHaveLength(0);
    });

    test("one run covers the whole append, causation chain and all", async () => {
      await post([
        { type: "Started", payload: {}, taskId: "t-1", correlationId: "c-1" },
        { type: "Counted", payload: { n: 1 }, taskId: "t-1", correlationId: "c-1" },
      ]);

      const stored = await history();
      expect(stored.map((e) => e.taskId)).toEqual(["t-1", "t-1"]);
      expect(stored.map((e) => e.correlationId)).toEqual(["c-1", "c-1"]);
      expect(stored[1]!.causationId).toBe(stored[0]!.id);
    });

    test("refuses two runs in one append", async () => {
      const res = await post([
        { type: "Started", payload: {}, taskId: "t-1" },
        { type: "Counted", payload: { n: 1 }, taskId: "t-2" },
      ]);
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: { code: string; message: string } };
      expect(body.error.code).toBe("mixed_runs");
      expect(body.error.message).toContain('task "t-1"');
      expect(body.error.message).toContain('task "t-2"');
      expect(await history()).toHaveLength(0);
    });

    test("a refused second event leaves the first out of the log", async () => {
      const res = await post([
        { type: "Started", payload: {} },
        { type: "Counted", payload: { n: "one" } },
      ]);
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: { code: string; message: string } };
      expect(body.error.code).toBe("invalid_payload");
      expect(body.error.message).toContain("index 1");
      expect(await history()).toHaveLength(0);
    });

    test("a system event anywhere in it refuses the whole batch", async () => {
      const res = await post([
        { type: "Counted", payload: { n: 1 } },
        { type: "stelis.RunSucceeded", payload: { taskId: "t1", data: {} } },
      ]);
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: { code: string } };
      expect(body.error.code).toBe("reserved_event_type");
      expect(await history()).toHaveLength(0);
    });

    test("rejects an element that is not an event", async () => {
      const res = await post([{ type: "Counted" }, "Counted"]);
      expect(res.status).toBe(400);
      const body = (await res.json()) as { error: { code: string } };
      expect(body.error.code).toBe("invalid_body");
      expect(await history()).toHaveLength(0);
    });

    test("an empty batch appends nothing", async () => {
      const res = await post([]);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual([]);
      expect(await history()).toHaveLength(0);
    });

    test("is what the client's own emitAll sends", async () => {
      const [started, counted] = await emitAll([Started.create({}), Counted.create({ n: 7 })], {
        url: base,
        origin: "script:sync.ts",
      });

      expect([started.type, counted.type]).toEqual(["Started", "Counted"]);
      expect([started.position, counted.position]).toEqual([1, 2]);
      expect(counted.payload.n).toBe(7);
      expect(started.timestamp).toBeInstanceOf(Date);
      expect((await history()).map((e) => e.origin)).toEqual(["script:sync.ts", "script:sync.ts"]);
    });

    test("reaches the live stream in the order it was appended", async () => {
      const stream = await openStream();
      const iter = frames(stream);

      await post([
        { type: "Started", payload: {} },
        { type: "Counted", payload: { n: 1 } },
      ]);

      const seen = await take(iter, 2);
      expect(seen.map((frame) => frame.event.type)).toEqual(["Started", "Counted"]);
      expect(seen.map((frame) => frame.id)).toEqual([1, 2]);
    });
  });
});

describe("POST /api/commands", () => {
  const sendCommand = (body: unknown) =>
    fetch(`${base}/api/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  test("records the command and the handler's events point back at it", async () => {
    const res = await sendCommand({ type: "Summarize", payload: { n: 5 } });
    expect(res.status).toBe(200);
    const sent = (await res.json()) as Envelope;
    expect(sent.kind).toBe("command");
    expect(sent.origin).toBe("http");

    await expect
      .poll(async () => (await history()).find((e) => e.type === "Counted"))
      .toMatchObject({
        payload: { n: 5 },
        causationId: sent.id,
        correlationId: sent.correlationId,
      });
    // The workflow records its end after the event, so wait for it before reading.
    await expect
      .poll(async () => (await history()).some((e) => e.type === "stelis.WorkflowSucceeded"))
      .toBe(true);

    // Events-only reads leave the command out; asking for both puts it first.
    expect((await history()).some((e) => e.id === sent.id)).toBe(false);
    const both: Envelope[] = [];
    for await (const e of log.read({ kinds: ["event", "command"] })) both.push(e);
    // The workflow records its own end after the event it emitted.
    expect(both.map((e) => e.type)).toEqual(["Summarize", "Counted", "stelis.WorkflowSucceeded"]);
  });

  test("refuses an unknown command, a reserved name, a bad payload and an array", async () => {
    const codes = async (body: unknown) =>
      ((await (await sendCommand(body)).json()) as { error: { code: string } }).error.code;

    expect(await codes({ type: "Nope", payload: {} })).toBe("unknown_command_type");
    expect(await codes({ type: "stelis.Anything", payload: {} })).toBe("reserved_command_type");
    expect(await codes({ type: "Summarize", payload: { n: "five" } })).toBe("invalid_payload");
    expect(await codes([{ type: "Summarize", payload: { n: 1 } }])).toBe("invalid_body");
    expect(await codes({ type: "Summarize", payload: { n: 1 }, origin: "workflow:x" })).toBe(
      "reserved_origin",
    );
    expect(await codes({ type: "Summarize", payload: { n: 1 }, origin: "handler:x" })).toBe(
      "reserved_origin",
    );
    expect(await history()).toEqual([]);
  });

  describe("?await=1", () => {
    const sendAwaited = (body: unknown, query = "await=1") =>
      fetch(`${base}/api/commands?${query}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });

    test("answers with what the handler caused once it has returned", async () => {
      const res = await sendAwaited({ type: "Count", payload: { n: 7 } });
      expect(res.status).toBe(200);
      const outcome = (await res.json()) as CommandOutcome;
      expect(outcome.status).toBe("done");
      expect(outcome.command).toMatchObject({ kind: "command", type: "Count" });
      expect(outcome.caused).toEqual([
        expect.objectContaining({
          type: "Counted",
          payload: { n: 7 },
          causationId: outcome.command.id,
          origin: "handler:Count",
        }),
      ]);
    });

    test("answers with the reason when the handler refuses", async () => {
      await (await sendAwaited({ type: "Count", payload: { n: 7 } })).json();
      const res = await sendAwaited({ type: "Count", payload: { n: 7 } });
      expect(res.status).toBe(200);
      expect((await res.json()) as CommandOutcome).toMatchObject({
        status: "rejected",
        reason: "7 already counted",
        caused: [],
      });
    });

    test("answers 202 pending only once the wait runs out", async () => {
      const stalled = await sendAwaited({ type: "Stall", payload: {} }, "await=1&timeoutMs=50");
      expect(stalled.status).toBe(202);
      expect((await stalled.json()) as CommandOutcome).toMatchObject({
        status: "pending",
        command: { type: "Stall" },
        caused: [],
      });
    });

    test("refuses a value other than 1 or true", async () => {
      const res = await sendAwaited({ type: "Count", payload: { n: 1 } }, "await=yes");
      expect(res.status).toBe(400);
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe("invalid_await");
    });
  });

  test("an event is not a command, nor a command an event", async () => {
    const asCommand = await sendCommand({ type: "Counted", payload: { n: 1 } });
    expect(((await asCommand.json()) as { error: { code: string } }).error.code).toBe(
      "unknown_command_type",
    );
    const asEvent = await post({ type: "Summarize", payload: { n: 1 } });
    expect(((await asEvent.json()) as { error: { code: string } }).error.code).toBe(
      "unknown_event_type",
    );
  });
});

describe("GET /api/events", () => {
  async function selected(query: string): Promise<Envelope[]> {
    const res = await fetch(`${base}/api/events?${query}`);
    expect(res.status).toBe(200);
    return ((await res.json()) as { events: Envelope[] }).events;
  }

  test("correlation selects the whole history through unrelated events before applying limit", async () => {
    const expected: Envelope[] = [];
    for (let i = 0; i < 3; i++) {
      expected.push(
        ...(await log.append(Keyed.create({ key: "chat" }), {
          origin: "cli",
          correlationId: "chat-1",
        })),
      );
      await log.append(
        Array.from({ length: 510 }, () => Keyed.create({ key: "other" })),
        {
          origin: "cli",
          correlationId: "chat-2",
        },
      );
    }
    const positions = expected.map((event) => event.position);
    expect((await selected("correlationId=chat-1")).map((event) => event.position)).toEqual(
      positions,
    );
    expect((await selected("correlationId=chat-1&limit=3")).map((event) => event.position)).toEqual(
      positions,
    );
    expect((await selected("correlationId=chat-1&limit=2")).map((event) => event.position)).toEqual(
      positions.slice(-2),
    );
  });

  test.each(["correlationId", "causationId", "streamId", "origin"] as const)(
    "%s filters the envelope and uses the last repeated value",
    async (field) => {
      const [match] = await log.append(Keyed.create({ key: "match" }), {
        origin: "cli",
        [field]: "wanted",
      });
      await log.append(Keyed.create({ key: "other" }), { origin: "other", [field]: "other" });
      expect((await selected(`${field}=wanted`)).map((event) => event.id)).toEqual([match!.id]);
      expect(await selected(`${field}=unknown`)).toEqual([]);
      expect((await selected(`${field}=unknown&${field}=wanted`)).map((event) => event.id)).toEqual(
        [match!.id],
      );
    },
  );

  test("envelope, payload, type and position filters compose", async () => {
    const options = {
      origin: "bot",
      correlationId: "chat",
      causationId: "message",
      streamId: "stream",
    };
    await log.append(Keyed.create({ key: "yes" }), options);
    const [match] = await log.append(Keyed.create({ key: "yes" }), options);
    await log.append(Keyed.create({ key: "no" }), options);
    await log.append(Keyed.create({ key: "yes" }), { ...options, origin: "other" });
    expect(
      (
        await selected(
          "correlationId=chat&causationId=message&streamId=stream&origin=bot&key=yes&types=Keyed&from=1&limit=1",
        )
      ).map((event) => event.id),
    ).toEqual([match!.id]);
  });

  test("comma-separated, repeated and mixed type lists select the same events", async () => {
    await log.append([Keyed.create({ key: "yes" }), Counted.create({ n: 1 }), Started.create({})], {
      origin: "cli",
    });
    const expected = await selected("types=Keyed&types=Counted");
    expect(expected.map((event) => event.type)).toEqual(["Keyed", "Counted"]);
    expect(await selected("types=Keyed,Counted")).toEqual(expected);
    expect(await selected("types=Keyed,Counted&types=Keyed")).toEqual(expected);
    expect(await selected("types=,Keyed,,Counted,")).toEqual(expected);
  });

  test("?kinds= selects commands, and refuses anything else", async () => {
    await log.append(Summarize.create({ n: 1 }), { origin: "cli" });
    // The workflow emits a count and then records its end, so two events follow.
    await expect.poll(async () => (await history()).length).toBe(2);

    const only = await fetch(`${base}/api/events?kinds=command`);
    expect(((await only.json()) as { events: Envelope[] }).events.map((e) => e.type)).toEqual([
      "Summarize",
    ]);
    const both = await fetch(`${base}/api/events?kinds=command&kinds=event`);
    expect(((await both.json()) as { events: Envelope[] }).events.map((e) => e.type)).toEqual([
      "Summarize",
      "Counted",
      "stelis.WorkflowSucceeded",
    ]);
    const bad = await fetch(`${base}/api/events?kinds=thing`);
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: { code: string } }).error.code).toBe("invalid_kinds");
  });

  test("answers with the selected history and nothing live", async () => {
    await log.append([Counted.create({ n: 0 }), Started.create({})], { origin: "cli" });
    await log.append(Counted.create({ n: 1 }), { origin: "cli" });

    const res = await fetch(`${base}/api/events?from=1&types=Counted`);
    const body = (await res.json()) as { events: Envelope[] };

    expect(res.status).toBe(200);
    expect(body.events.map((event) => event.position)).toEqual([3]);
    expect(body.events[0]!.payload).toEqual({ n: 1 });
  });

  test("rejects an unparseable ?from", async () => {
    const res = await fetch(`${base}/api/events?from=abc`);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("invalid_from");
  });

  test("a payload filter and a type filter compose", async () => {
    await log.append(
      [Keyed.create({ key: "o/r#1" }), Keyed.create({ key: "o/r#2" }), Counted.create({ n: 1 })],
      { origin: "cli" },
    );

    const res = await fetch(`${base}/api/events?types=Keyed&key=${encodeURIComponent("o/r#2")}`);
    const body = (await res.json()) as { events: Envelope[] };

    expect(body.events).toHaveLength(1);
    expect(body.events[0]!.payload).toEqual({ key: "o/r#2" });
  });

  test("?limit keeps only the last matches", async () => {
    await log.append(
      [Counted.create({ n: 1 }), Counted.create({ n: 2 }), Counted.create({ n: 3 })],
      { origin: "cli" },
    );

    const res = await fetch(`${base}/api/events?limit=2`);
    const body = (await res.json()) as { events: Envelope[] };

    expect(body.events.map((event) => event.position)).toEqual([2, 3]);
  });

  test("rejects an unparseable ?limit", async () => {
    const res = await fetch(`${base}/api/events?limit=0`);
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("invalid_limit");
  });
});

describe("GET /api/events/last", () => {
  test("reads the latest matching event through the client without replaying history", async () => {
    await log.append(
      [Counted.create({ n: 1 }), Counted.create({ n: 2 }), Keyed.create({ key: "later" })],
      { origin: "cli" },
    );
    const replay = vi.spyOn(log, "read");
    const latest = await readLastEvent(Counted, { url: base });
    expect(latest?.payload).toEqual({ n: 2 });
    expect(latest?.position).toBe(2);
    expect(latest?.timestamp).toBeInstanceOf(Date);
    expect(replay).not.toHaveBeenCalled();
    replay.mockRestore();
  });

  test("returns null on the wire and undefined to the client when absent", async () => {
    const response = await fetch(`${base}/api/events/last?type=Counted`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ event: null });
    expect(await readLastEvent(Counted, { url: base })).toBeUndefined();
  });

  test.each(["", "?type=", "?type=Counted&type=Keyed"])(
    "rejects a missing, empty or repeated type: %s",
    async (query) => {
      const response = await fetch(`${base}/api/events/last${query}`);
      expect(response.status).toBe(400);
    },
  );
});

describe("GET /api/tasks/:id", () => {
  // Board state is a fold over the live tail, which trails the append by a tick.
  async function folded(taskId: string): Promise<void> {
    await vi.waitFor(() => {
      if (taskBoard.get(taskId) === undefined) throw new Error(`task "${taskId}" not folded`);
    });
  }

  async function terminal(taskId: string): Promise<void> {
    await vi.waitFor(() => {
      if (taskBoard.get(taskId)?.status !== "succeeded") {
        throw new Error(`task "${taskId}" not terminal`);
      }
    });
  }

  test("serves the fold for a running run, with its workflow and correlation", async () => {
    await log.append(
      RunStarted.create({
        taskId: "t-1",
        taskType: WORKFLOW_STEP_TASK_TYPE,
        input: { workflow: "flow", command: "true" },
      }),
      {
        origin: "workflow:flow",
        taskId: "t-1",
        correlationId: "corr-1",
        workflowId: "w-1",
      },
    );
    await folded("t-1");

    const res = await fetch(`${base}/api/tasks/t-1`);
    const { task } = (await res.json()) as { task: Record<string, unknown> };

    expect(res.status).toBe(200);
    expect(task).toMatchObject({
      taskId: "t-1",
      taskType: WORKFLOW_STEP_TASK_TYPE,
      status: "running",
      input: { workflow: "flow", command: "true" },
      workflowId: "w-1",
      correlationId: "corr-1",
    });
    expect(typeof task.startedAt).toBe("string");
  });

  test("shows the outcome payload once the run finishes", async () => {
    await log.append(
      RunStarted.create({
        taskId: "t-2",
        taskType: WORKFLOW_STEP_TASK_TYPE,
        input: { workflow: "flow", command: "true" },
      }),
      { origin: "workflow:flow", taskId: "t-2", correlationId: "corr-2" },
    );
    await log.append(RunSucceeded.create({ taskId: "t-2", data: { branch: "feature/x" } }), {
      origin: "server",
      taskId: "t-2",
      correlationId: "corr-2",
    });
    await terminal("t-2");

    const res = await fetch(`${base}/api/tasks/t-2`);
    const { task } = (await res.json()) as { task: Record<string, unknown> };

    expect(task).toMatchObject({ status: "succeeded", data: { branch: "feature/x" } });
  });

  test("answers 404 for a task the log has never seen", async () => {
    const res = await fetch(`${base}/api/tasks/no-such-task`);
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("unknown_task");
  });
});

describe("GET /api/tasks", () => {
  test("lists every run in start order, narrowed by ?type=", async () => {
    await log.append(
      RunStarted.create({
        taskId: "step",
        taskType: WORKFLOW_STEP_TASK_TYPE,
        input: { workflow: "flow", command: "true" },
      }),
      { origin: "workflow:flow", taskId: "step" },
    );
    await log.append(
      RunStarted.create({
        taskId: "session",
        taskType: BOT_SESSION_TASK_TYPE,
        input: { bot: "helper", chatId: "c-1", command: "true" },
      }),
      { origin: "bot:helper", taskId: "session" },
    );
    await vi.waitFor(() => expect(taskBoard.get("session")).toBeDefined());

    const ids = async (query: string) =>
      (
        (await (await fetch(`${base}/api/tasks${query}`)).json()) as { tasks: { taskId: string }[] }
      ).tasks.map((task) => task.taskId);
    expect(await ids("")).toEqual(["step", "session"]);
    expect(await ids(`?type=${BOT_SESSION_TASK_TYPE}`)).toEqual(["session"]);
  });
});

describe("GET /api/tasks/:id/logs", () => {
  // A server of its own, composed with a store: the one above has none, which is
  // what the last case in each block here covers.
  let logged: StelisServer;
  let loggedBase: string;
  let taskLogs: TaskLogStore;

  beforeEach(async () => {
    taskLogs = new TaskLogStore(pool, { schema });
    await taskLogs.ensureSchema();
    logged = createStelisServer({
      log,
      events: registry,
      taskService: new TaskService({ log, taskBoard }),
      taskLogs,
    });
    loggedBase = `http://127.0.0.1:${await logged.listen(0)}`;
  });

  afterEach(async () => {
    await logged.close();
  });

  test("returns what the session recorded, in the chunks it was recorded in", async () => {
    await taskLogs.append("t-1", ["\x1b[2m$ claude\x1b[0m\r\n", "working…\r\n"]);
    const res = await fetch(`${loggedBase}/api/tasks/t-1/logs`);
    expect(await res.json()).toEqual({
      chunks: ["\x1b[2m$ claude\x1b[0m\r\n", "working…\r\n"],
    });
  });

  test("answers with nothing recorded for a task no session ran for", async () => {
    const res = await fetch(`${loggedBase}/api/tasks/never-worked/logs`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ chunks: [] });
  });

  test("answers the same way when nothing recorded logs at all", async () => {
    const res = await fetch(`${base}/api/tasks/t-1/logs`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ chunks: [] });
  });

  test("timestamped output validates cursors and returns exact run scopes", async () => {
    await taskLogs.append("t-1", ["first"]);
    await taskLogs.append("t-10", ["other"]);
    const response = await fetch(`${loggedBase}/api/logs/entries?task=t-1`);
    const page = (await response.json()) as {
      entries: { id: string; recordedAt: string; taskId: string }[];
    };
    expect(page.entries).toHaveLength(1);
    expect(page.entries[0]).toMatchObject({
      id: expect.any(String),
      recordedAt: expect.any(String),
      taskId: "t-1",
    });
    for (const query of [
      "before=-1",
      "after=1.5",
      "before=1&after=2",
      "before=9223372036854775808",
      "before=1&before=2",
    ]) {
      expect((await fetch(`${loggedBase}/api/logs/entries?${query}`)).status).toBe(400);
    }
    const unavailable = await fetch(`${base}/api/logs/entries`);
    expect(await unavailable.json()).toEqual({ entries: [], hasMore: false, available: false });
  });

  describe("the index at GET /api/logs", () => {
    const listed = async (query = "") => {
      const res = await fetch(`${loggedBase}/api/logs${query}`);
      const { logs } = (await res.json()) as { logs: { taskId: string; bytes: number }[] };
      return logs;
    };

    test("lists which tasks have a log, most recently written first", async () => {
      await taskLogs.append("t-1", ["one"]);
      await taskLogs.append("t-2", ["two", "more"]);

      expect(await listed()).toEqual([
        expect.objectContaining({ taskId: "t-2", bytes: 7 }),
        expect.objectContaining({ taskId: "t-1", bytes: 3 }),
      ]);
    });

    test("narrows to a task id substring", async () => {
      await taskLogs.append("019fc754-aaaa", ["one"]);
      await taskLogs.append("019fc999-bbbb", ["two"]);

      expect((await listed("?task=fc754")).map((log) => log.taskId)).toEqual(["019fc754-aaaa"]);
      expect(await listed("?task=no-such-task")).toEqual([]);
    });

    test("is empty when nothing recorded logs at all", async () => {
      const res = await fetch(`${base}/api/logs`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ logs: [] });
    });
  });
});

describe("GET /api/events/stream", () => {
  test("carries commands only when ?kinds= asks for them", async () => {
    await log.append(Summarize.create({ n: 1 }), { origin: "cli" });
    // A count, then the workflow's own recorded end.
    await expect.poll(async () => (await history()).length).toBe(2);

    const controller = new AbortController();
    openStreams.push(controller);
    const res = await fetch(`${base}/api/events/stream?kinds=event&kinds=command`, {
      signal: controller.signal,
    });
    const both = await take(frames(res), 2);
    expect(both.map((f) => f.event.type)).toEqual(["Summarize", "Counted"]);

    const plain = new AbortController();
    openStreams.push(plain);
    const eventsOnly = await take(
      frames(await fetch(`${base}/api/events/stream`, { signal: plain.signal })),
      1,
    );
    expect(eventsOnly.map((f) => f.event.type)).toEqual(["Counted"]);
  });

  test("streams history then live events, in order and without duplicates", async () => {
    await log.append([Counted.create({ n: 0 }), Counted.create({ n: 1 })], { origin: "cli" });

    const iter = frames(await openStream());
    const replayed = await take(iter, 2);
    expect(replayed.map((f) => f.id)).toEqual([1, 2]);
    expect(replayed.map((f) => f.event.payload)).toEqual([{ n: 0 }, { n: 1 }]);

    // Appended only after the replay has been consumed, so this one can only
    // arrive over the live tail.
    await post({ type: "Counted", payload: { n: 2 } });

    const live = await take(iter, 1);
    expect(live[0]!.id).toBe(3);
    expect(live[0]!.event.payload).toEqual({ n: 2 });
    expect(live[0]!.event.origin).toBe("http");
  });

  test("resumes after the position in Last-Event-ID", async () => {
    await log.append(
      [Counted.create({ n: 0 }), Counted.create({ n: 1 }), Counted.create({ n: 2 })],
      { origin: "cli" },
    );

    const iter = frames(await openStream({ "last-event-id": "2" }));
    const resumed = await take(iter, 1);
    expect(resumed[0]!.id).toBe(3);
    expect(resumed[0]!.event.payload).toEqual({ n: 2 });
  });

  test("honours ?from over Last-Event-ID", async () => {
    await log.append([Counted.create({ n: 0 }), Counted.create({ n: 1 })], { origin: "cli" });

    const iter = frames(await openStream({ "last-event-id": "1" }, "?from=0"));
    const replayed = await take(iter, 2);
    expect(replayed.map((f) => f.id)).toEqual([1, 2]);
  });

  // A client folding the log shows a loading state until this arrives; the
  // replay-to-live bridge is otherwise invisible.
  test("marks the switch from history to live", async () => {
    await log.append([Counted.create({ n: 0 }), Counted.create({ n: 1 })], { origin: "cli" });

    const res = await openStream();
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let written = "";
    while (!written.includes(`event: ${SSE_CAUGHT_UP}`)) {
      const { value, done } = await reader.read();
      if (done) throw new Error("the stream ended before the marker");
      written += decoder.decode(value, { stream: true });
    }

    // After both history events, not before them.
    expect(written.indexOf('"n":1')).toBeLessThan(written.indexOf(`event: ${SSE_CAUGHT_UP}`));
  });

  test("rejects an unparseable ?from rather than replaying everything", async () => {
    const res = await openStream({}, "?from=abc");
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("invalid_from");
  });
});

describe("SSE lifecycle", () => {
  test("keeps an idle stream alive with heartbeat comments", async () => {
    const res = await openStream();
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    // The catch-up marker is written first; the heartbeat is what follows on a
    // stream with nothing to send.
    let written = "";
    while (!written.includes("\n: ping")) {
      const { value, done } = await reader.read();
      if (done) throw new Error("the stream ended before a heartbeat");
      written += decoder.decode(value, { stream: true });
    }
    // Not `startsWith`: a cold pool connection can be slower than the 20ms
    // heartbeat this server is configured with, and which came first is not what
    // this test is about.
    expect(written).toContain(`event: ${SSE_CAUGHT_UP}\ndata: {}\n\n`);
  });

  test("detaches the log subscriber when the client disconnects", async () => {
    // The workflow router follows the live tail too, so it holds one already.
    const baseline = log.subscriberCount;

    const controller = new AbortController();
    await fetch(`${base}/api/events/stream`, { signal: controller.signal });
    await until(() => log.subscriberCount === baseline + 1, "the stream to subscribe");

    controller.abort();
    await until(() => log.subscriberCount === baseline, "the stream to unsubscribe");
  });

  test("close() ends an open stream instead of waiting for it", async () => {
    const iter = frames(await openStream());
    await post({ type: "Counted", payload: { n: 0 } });
    await take(iter, 1);

    await server.close();
    await expect(fetch(`${base}/api/health`)).rejects.toThrow();
  });
});

describe("GET /api/workflows", () => {
  test("reflects an instance spawned by an emitted trigger", async () => {
    await post({ type: "Started", payload: {} });

    const [instance] = await workflows((list) => list.length > 0);
    expect(instance.name).toBe("watched");
    expect(instance.status).toBe("running");
    expect(instance.startedAtPosition).toBe(1);
    expect(instance.orphanedOutcomes).toEqual([]);
  });

  test("an emit cannot drive a live instance, whatever workflow id it names", async () => {
    await post({ type: "Started", payload: {} });
    const [instance] = await workflows((list) => list.length > 0);

    await post({
      type: "Counted",
      payload: { n: 1 },
      origin: "script:work.ts",
      workflowId: instance.workflowId,
    });

    // A second trigger, so the wait below cannot race the emit.
    await post({ type: "Started", payload: {} });
    const list = await workflows((seen) => seen.length > 1);

    const after = list.find((one) => one.workflowId === instance.workflowId)!;
    expect(after.status).toBe("running");
  });
});

describe("unknown route", () => {
  test("is a 404 with a code", async () => {
    const res = await fetch(`${base}/api/nope`);
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("not_found");
  });
});

test("the removed cron endpoints return 404", async () => {
  expect((await fetch(`${base}/api/crons`)).status).toBe(404);
  expect((await fetch(`${base}/api/crons/tick/run`, { method: "POST" })).status).toBe(404);
});

describe("emitFromUi: false", () => {
  let closed: StelisServer;
  let url: string;

  beforeEach(async () => {
    closed = createStelisServer({
      log,
      events: registry,
      taskService: new TaskService({ log, taskBoard }),
      emitFromUi: false,
    });
    url = `http://127.0.0.1:${await closed.listen(0)}`;
  });

  afterEach(async () => {
    await closed.close();
  });

  const emitFrom = (headers: Record<string, string>) =>
    fetch(`${url}/api/events`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ type: "Counted", payload: { n: 1 } }),
    });

  test("refuses a browser, pointing at send and commands, and takes a script", async () => {
    const browser = await emitFrom({ origin: "http://localhost:1236" });
    expect(browser.status).toBe(403);
    const { error } = (await browser.json()) as { error: { code: string; message: string } };
    expect(error.code).toBe("emit_from_ui_off");
    expect(error.message).toMatch(/send\(\)/);
    expect(error.message).toMatch(/\/api\/commands/);

    const script = await emitFrom({});
    expect(script.status).toBe(200);
    expect(await history()).toHaveLength(1);
  });
});
