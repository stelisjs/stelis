import { afterAll, afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { Pool } from "pg";
import { z } from "zod";
import {
  buildEventRegistry,
  event,
  type Envelope,
  type PendingEvent,
} from "../../../core/eventsourcing/definitions/event.js";
import {
  buildCommandRegistry,
  buildQueryRegistry,
  command,
  type CommandOutcome,
  type CommandReceipt,
} from "../../../core/eventsourcing/definitions/command.js";
import { createLogGetState } from "../../../core/eventsourcing/services/get-state.js";
import { Queries } from "../../../core/eventsourcing/services/queries.js";
import type { RunLogReads } from "../../../core/runs/ports/run-log.js";
import { runHandlers } from "../../../core/runs/handlers/run-handlers.js";
import { EventStore } from "../../postgres/event-store.js";
import { EventLog } from "../../../core/eventsourcing/services/event-log.js";
import { projection } from "../../../core/eventsourcing/definitions/projection.js";
import {
  ReactionRouter,
  type CommandInstance,
  type ProcessManagerInstance,
} from "../../../core/runs/services/reaction-router.js";
import { defineHandler, defineProcessManager } from "../../../core/runs/definitions/reaction.js";
import { RunLogStore } from "../../postgres/run-log-store.js";
import { createStelisServer, type StelisServer } from "../app.js";
import {
  ListInFlightCommands,
  ListProcessManagers,
  ListRuns,
  ReadLogEntries,
  ReadRun,
  ReadRunLogs,
  stelisQueries,
} from "../../../core/system/commands/stelis-commands.js";
import {
  RunStarted,
  RunSucceeded,
  stelisEvents,
} from "../../../core/system/events/stelis-events.js";
import {
  BOT_SESSION_RUN_TYPE,
  STEP_RUN_TYPE,
} from "../../../core/system/definitions/stelis-runs.js";
import { RunBoard } from "../../../core/runs/services/run-board.js";
import { RunService } from "../../../core/runs/services/run-service.js";
import { SSE_CAUGHT_UP, SSE_SNAPSHOT } from "../../../shared/sse.js";
import { buildSnapshots, type Snapshots } from "../../../core/eventsourcing/services/snapshots.js";
import { readLastEvent } from "../../../client/stelis-api.js";

const connectionString =
  process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis";

const pool = new Pool({ connectionString });

const Counted = event("Counted", z.object({ n: z.number() }));
const Started = event("Started", z.object({}));
const Keyed = event("Keyed", z.object({ key: z.string() }));
const registry = buildEventRegistry({ ...stelisEvents, Counted, Started, Keyed });
const Summarize = command("Summarize", z.object({ n: z.number() }));
const Count = command("Count", z.object({ n: z.number() }));
const Stall = command("Stall", z.object({}));
const commands = buildCommandRegistry({ Summarize, Count, Stall });

const counted = projection([Counted], {
  initial: (): number[] => [],
  reduce: (ns, e) => (Counted.is(e) ? [...ns, e.payload.n] : ns),
});

const counting = defineHandler({
  trigger: Count,
  handler: async (sent, { getState, emit }) => {
    const seen = await getState(counted);
    if (seen.includes(sent.payload.n)) {
      throw new Error(`${sent.payload.n} already counted`);
    }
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

const watched = defineProcessManager({
  trigger: Started,
  handler: (_, { signal }) =>
    new Promise<void>((resolve) => {
      signal.addEventListener("abort", () => resolve(), { once: true });
    }),
});

const summarizer = defineHandler({
  trigger: Summarize,
  handler: async (sent, { emit }) => {
    await emit(Counted.create({ n: sent.payload.n }));
  },
});

let schema: string;
let log: EventLog;
let reactions: ReactionRouter;
let runBoard: RunBoard;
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
  reactions = new ReactionRouter({
    log,
    processManagers: { watched },
    handlers: [summarizer, counting, staller],
    executor: {
      run: () => Promise.reject(new Error("no steps here")),
      kill: async () => {},
    },
  });
  await reactions.start();
  runBoard = new RunBoard({ log });
  await runBoard.start();
  server = serve();
  base = `http://127.0.0.1:${await server.listen(0)}`;
});

afterEach(async () => {
  for (const controller of openStreams) {
    controller.abort();
  }
  openStreams.length = 0;
  await reactions.stop();
  runBoard.stop();
  await server.close();
  await pool.query(`drop schema if exists "${schema}" cascade`);
});

afterAll(async () => {
  await pool.end();
});

const appended = (pending: PendingEvent) => log.append(pending, { origin: "test" });

function serve(runLogs?: RunLogReads, snapshots?: Snapshots): StelisServer {
  const runService = new RunService({ log, runBoard });
  const queries = new Queries({
    queries: buildQueryRegistry(stelisQueries),
    handlers: runHandlers({ runs: runService, runLogs, reactions: () => reactions }),
    getState: createLogGetState(log),
  });
  return createStelisServer({ log, snapshots, queries, reactions, runService, heartbeatMs: 20 });
}

const ask = (url: string, type: string, input: Record<string, unknown> = {}) =>
  fetch(`${url}/api/queries/${type}?${new URLSearchParams({ input: JSON.stringify(input) })}`);

async function history(): Promise<Envelope[]> {
  const events: Envelope[] = [];
  for await (const e of log.read()) {
    events.push(e);
  }
  return events;
}

interface Frame {
  id: number;
  type?: string;
  event: Envelope;
}

async function* frames(res: Response): AsyncGenerator<Frame> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      return;
    }
    buffer += decoder.decode(value, { stream: true });
    let boundary = buffer.indexOf("\n\n");
    while (boundary !== -1) {
      const lines = buffer.slice(0, boundary).split("\n");
      buffer = buffer.slice(boundary + 2);
      const data = lines.find((line) => line.startsWith("data: "));
      const id = lines.find((line) => line.startsWith("id: "));
      const type = lines.find((line) => line.startsWith("event: "))?.slice(7);
      if (data && id) {
        const event = JSON.parse(data.slice(6)) as Envelope;
        yield { id: Number(id.slice(4)), ...(type && { type }), event };
      }
      boundary = buffer.indexOf("\n\n");
    }
  }
}

async function take(iter: AsyncGenerator<Frame>, n: number): Promise<Frame[]> {
  const out: Frame[] = [];
  for (let i = 0; i < n; i++) {
    const { value, done } = await iter.next();
    if (done) {
      break;
    }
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
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`timed out waiting for ${what}`);
}

async function processManagers(
  until: (list: ProcessManagerInstance[]) => boolean,
): Promise<ProcessManagerInstance[]> {
  for (let attempt = 0; attempt < 50; attempt++) {
    const res = await ask(base, ListProcessManagers.name);
    const body = (await res.json()) as { processManagers: ProcessManagerInstance[] };
    if (until(body.processManagers)) {
      return body.processManagers;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("process manager snapshot never satisfied the condition");
}

describe("GET /api/health", () => {
  test("reports ok and the package version", async () => {
    const res = await fetch(`${base}/api/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, version: expect.any(String) });
  });
});

describe("cross-origin access", () => {
  test("answers a UI's preflight and names its origin on the response", async () => {
    const origin = "http://localhost:1236";
    const preflight = await fetch(`${base}/api/commands`, {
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
    const preflight = await fetch(`${base}/api/commands`, {
      method: "OPTIONS",
      headers: { origin, "access-control-request-method": "POST" },
    });

    expect(preflight.headers.get("access-control-allow-origin")).toBeNull();
    expect(preflight.status).toBe(404);

    const res = await fetch(`${base}/api/health`, { headers: { origin } });
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  test("refuses a write from a foreign origin even when it needs no preflight", async () => {
    const res = await fetch(`${base}/api/runs/t-1/success`, {
      method: "POST",
      headers: { origin: "https://evil.example", "content-type": "multipart/form-data" },
      body: "",
    });

    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("foreign_origin");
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
    const { command: sent, handled } = (await res.json()) as CommandReceipt;
    expect(handled).toBe(true);
    expect(sent.kind).toBe("command");
    expect(sent.origin).toBe("http");

    await expect
      .poll(async () => (await history()).find((e) => e.type === "Counted"))
      .toMatchObject({
        payload: { n: 5 },
        causationId: sent.id,
        correlationId: sent.correlationId,
      });
    await expect
      .poll(async () => (await history()).some((e) => e.type === "stelis.CommandHandled"))
      .toBe(true);

    expect((await history()).some((e) => e.id === sent.id)).toBe(false);
    const both: Envelope[] = [];
    for await (const e of log.read({ kinds: ["event", "command"] })) {
      both.push(e);
    }
    expect(both.map((e) => e.type)).toEqual(["Summarize", "Counted", "stelis.CommandHandled"]);
  });

  test("records the origin and the run the body names", async () => {
    const res = await sendCommand({
      type: "Stall",
      payload: {},
      origin: "script:sync.ts",
      runId: "t-1",
      correlationId: "c-1",
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      command: { origin: "script:sync.ts", runId: "t-1", correlationId: "c-1" },
    });
  });

  test("rejects an oversized body", async () => {
    const res = await sendCommand({
      type: "Summarize",
      payload: { n: 1, pad: "x".repeat(2_000_000) },
    });
    expect(res.status).toBe(413);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("body_too_large");
  });

  test("rejects a malformed body", async () => {
    const res = await fetch(`${base}/api/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{ not json",
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("invalid_json");
  });

  test("refuses an unknown command, a reserved name, a bad payload and an array", async () => {
    const codes = async (body: unknown) =>
      ((await (await sendCommand(body)).json()) as { error: { code: string } }).error.code;

    expect(await codes({ type: "Nope", payload: {} })).toBe("unknown_command_type");
    expect(await codes({ type: "stelis.Anything", payload: {} })).toBe("reserved_command_type");
    expect(await codes({ type: "Summarize", payload: { n: "five" } })).toBe("invalid_payload");
    expect(await codes([{ type: "Summarize", payload: { n: 1 } }])).toBe("invalid_body");
    expect(await codes({ type: "Summarize", payload: { n: 1 }, origin: "process-manager:x" })).toBe(
      "reserved_origin",
    );
    expect(await codes({ type: "Summarize", payload: { n: 1 }, origin: "handler:x" })).toBe(
      "reserved_origin",
    );
    expect(await history()).toEqual([]);
  });

  test("takes the payload as the whole body when the path names the command", async () => {
    const res = await fetch(`${base}/api/commands/Summarize`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ n: 7, extra: "dropped" }),
    });
    expect(res.status).toBe(200);
    const sent = (await res.json()) as Envelope;
    expect(sent).toMatchObject({ type: "Summarize", origin: "http" });
    expect(sent.payload).toEqual({ n: 7 });
    await expect
      .poll(async () => (await history()).find((e) => e.type === "Counted")?.payload)
      .toEqual({ n: 7 });
  });

  test("stamps the run the path names on the command", async () => {
    const res = await fetch(`${base}/api/runs/run-7/commands/Summarize`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ n: 7 }),
    });
    expect(res.status).toBe(200);
    const sent = (await res.json()) as Envelope;
    expect(sent).toMatchObject({ type: "Summarize", runId: "run-7", payload: { n: 7 } });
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

  test("an event type is not a command", async () => {
    const asCommand = await sendCommand({ type: "Counted", payload: { n: 1 } });
    expect(((await asCommand.json()) as { error: { code: string } }).error.code).toBe(
      "unknown_command_type",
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
    await expect.poll(async () => (await history()).length).toBe(2);

    const only = await fetch(`${base}/api/events?kinds=command`);
    expect(((await only.json()) as { events: Envelope[] }).events.map((e) => e.type)).toEqual([
      "Summarize",
    ]);
    const both = await fetch(`${base}/api/events?kinds=command&kinds=event`);
    expect(((await both.json()) as { events: Envelope[] }).events.map((e) => e.type)).toEqual([
      "Summarize",
      "Counted",
      "stelis.CommandHandled",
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

describe("stelis.ReadRun", () => {
  async function folded(runId: string): Promise<void> {
    await vi.waitFor(() => {
      if (runBoard.get(runId) === undefined) {
        throw new Error(`run "${runId}" not folded`);
      }
    });
  }

  async function terminal(runId: string): Promise<void> {
    await vi.waitFor(() => {
      if (runBoard.get(runId)?.status !== "succeeded") {
        throw new Error(`run "${runId}" not terminal`);
      }
    });
  }

  test("serves the fold for a running run, with its tags and correlation", async () => {
    await log.append(
      RunStarted.create({
        runId: "t-1",
        runType: STEP_RUN_TYPE,
        tags: { commandId: "cmd-1", handler: "Flow", command: "true" },
      }),
      { origin: "handler:Flow", runId: "t-1", correlationId: "corr-1" },
    );
    await folded("t-1");

    const res = await ask(base, ReadRun.name, { runId: "t-1" });
    const { run } = (await res.json()) as { run: Record<string, unknown> };

    expect(res.status).toBe(200);
    expect(run).toMatchObject({
      runId: "t-1",
      runType: STEP_RUN_TYPE,
      status: "running",
      tags: { commandId: "cmd-1", handler: "Flow", command: "true" },
      correlationId: "corr-1",
    });
    expect(typeof run.startedAt).toBe("string");
  });

  test("shows the outcome payload once the run finishes", async () => {
    await log.append(
      RunStarted.create({
        runId: "t-2",
        runType: STEP_RUN_TYPE,
        tags: { commandId: "cmd-1", handler: "Flow", command: "true" },
      }),
      { origin: "handler:Flow", runId: "t-2", correlationId: "corr-2" },
    );
    await log.append(RunSucceeded.create({ runId: "t-2", data: { branch: "feature/x" } }), {
      origin: "server",
      runId: "t-2",
      correlationId: "corr-2",
    });
    await terminal("t-2");

    const res = await ask(base, ReadRun.name, { runId: "t-2" });
    const { run } = (await res.json()) as { run: Record<string, unknown> };

    expect(run).toMatchObject({ status: "succeeded", data: { branch: "feature/x" } });
  });

  test("is rejected for a run the log has never seen", async () => {
    const res = await ask(base, ReadRun.name, { runId: "no-such-run" });
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({
      error: { code: "query_rejected", message: 'Unknown run "no-such-run".' },
    });
  });
});

describe("stelis.ListRuns", () => {
  test("lists every run in start order, narrowed by type", async () => {
    await log.append(
      RunStarted.create({
        runId: "step",
        runType: STEP_RUN_TYPE,
        tags: { commandId: "cmd-1", handler: "Flow", command: "true" },
      }),
      { origin: "handler:Flow", runId: "step" },
    );
    await log.append(
      RunStarted.create({
        runId: "session",
        runType: BOT_SESSION_RUN_TYPE,
        tags: { bot: "helper", chatId: "c-1", command: "true" },
      }),
      { origin: "bot:helper", runId: "session" },
    );
    await vi.waitFor(() => expect(runBoard.get("session")).toBeDefined());

    const ids = async (input: Record<string, unknown>) => {
      const res = await ask(base, ListRuns.name, input);
      const { runs } = (await res.json()) as { runs: { runId: string }[] };
      return runs.map((run) => run.runId);
    };
    expect(await ids({})).toEqual(["step", "session"]);
    expect(await ids({ type: BOT_SESSION_RUN_TYPE })).toEqual(["session"]);
  });
});

describe("stelis.ReadRunLogs and stelis.ReadLogEntries", () => {
  let logged: StelisServer;
  let loggedBase: string;
  let runLogs: RunLogStore;

  beforeEach(async () => {
    runLogs = new RunLogStore(pool, { schema });
    await runLogs.ensureSchema();
    logged = serve(runLogs);
    loggedBase = `http://127.0.0.1:${await logged.listen(0)}`;
  });

  afterEach(async () => {
    await logged.close();
  });

  test("returns what the session recorded, in the chunks it was recorded in", async () => {
    await runLogs.append("t-1", ["\x1b[2m$ claude\x1b[0m\r\n", "working…\r\n"]);
    const res = await ask(loggedBase, ReadRunLogs.name, { runId: "t-1" });
    expect(await res.json()).toEqual({
      chunks: ["\x1b[2m$ claude\x1b[0m\r\n", "working…\r\n"],
    });
  });

  test("answers with nothing recorded for a run that recorded nothing", async () => {
    const res = await ask(loggedBase, ReadRunLogs.name, { runId: "never-worked" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ chunks: [] });
  });

  test("answers the same way when nothing recorded logs at all", async () => {
    const res = await ask(base, ReadRunLogs.name, { runId: "t-1" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ chunks: [] });
  });

  test("timestamped output validates cursors and returns exact run scopes", async () => {
    await runLogs.append("t-1", ["first"]);
    await runLogs.append("t-10", ["other"]);
    const response = await ask(loggedBase, ReadLogEntries.name, { runIds: ["t-1"] });
    const page = (await response.json()) as {
      entries: { id: string; recordedAt: string; runId: string }[];
    };
    expect(page.entries).toHaveLength(1);
    expect(page.entries[0]).toMatchObject({
      id: expect.any(String),
      recordedAt: expect.any(String),
      runId: "t-1",
    });
    for (const input of [
      { before: "-1" },
      { after: "1.5" },
      { before: "1", after: "2" },
      { before: "9223372036854775808" },
      { before: ["1", "2"] },
    ]) {
      expect((await ask(loggedBase, ReadLogEntries.name, input)).status).toBe(400);
    }
    const unavailable = await ask(base, ReadLogEntries.name);
    expect(await unavailable.json()).toEqual({ entries: [], hasMore: false, available: false });
  });
});

describe("GET /api/events/stream", () => {
  test("carries commands only when ?kinds= asks for them", async () => {
    await log.append(Summarize.create({ n: 1 }), { origin: "cli" });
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

    await appended(Counted.create({ n: 2 }));

    const live = await take(iter, 1);
    expect(live[0]!.id).toBe(3);
    expect(live[0]!.event.payload).toEqual({ n: 2 });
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

  test("marks the switch from history to live", async () => {
    await log.append([Counted.create({ n: 0 }), Counted.create({ n: 1 })], { origin: "cli" });

    const res = await openStream();
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let written = "";
    while (!written.includes(`event: ${SSE_CAUGHT_UP}`)) {
      const { value, done } = await reader.read();
      if (done) {
        throw new Error("the stream ended before the marker");
      }
      written += decoder.decode(value, { stream: true });
    }

    expect(written.indexOf('"n":1')).toBeLessThan(written.indexOf(`event: ${SSE_CAUGHT_UP}`));
  });

  test("rejects an unparseable ?from rather than replaying everything", async () => {
    const res = await openStream({}, "?from=abc");
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("invalid_from");
  });
});

describe("GET /api/events/stream?snapshot=", () => {
  const ui = "./ui/app";

  beforeEach(async () => {
    await log.append([Counted.create({ n: 0 }), Counted.create({ n: 1 })], { origin: "cli" });
    const snapshots = await buildSnapshots(log, [{ entrypoint: ui, snapshots: { counted } }]);
    await server.close();
    server = serve(undefined, snapshots);
    base = `http://127.0.0.1:${await server.listen(0)}`;
    await appended(Counted.create({ n: 2 }));
  });

  test("starts with the UI's snapshot, then the entries appended after it", async () => {
    const iter = frames(await openStream({}, `?snapshot=${encodeURIComponent(ui)}`));
    const [start, next] = await take(iter, 2);
    expect(start).toEqual({ id: 2, type: SSE_SNAPSHOT, event: { counted: [0, 1] } });
    expect(next!.id).toBe(3);
    expect(next!.event.payload).toEqual({ n: 2 });

    await appended(Counted.create({ n: 3 }));
    expect((await take(iter, 1))[0]!.event.payload).toEqual({ n: 3 });
  });

  test("an unknown UI gets the whole log and no snapshot", async () => {
    const replayed = await take(frames(await openStream({}, "?snapshot=constructor")), 3);
    expect(replayed.map((frame) => [frame.type, frame.id])).toEqual([
      [undefined, 1],
      [undefined, 2],
      [undefined, 3],
    ]);
  });

  test("a resumed stream gets no second snapshot", async () => {
    const query = `?snapshot=${encodeURIComponent(ui)}`;
    const [resumed] = await take(frames(await openStream({ "last-event-id": "2" }, query)), 1);
    expect(resumed).toMatchObject({ id: 3, event: { payload: { n: 2 } } });
    expect(resumed!.type).toBeUndefined();
  });
});

describe("SSE lifecycle", () => {
  test("keeps an idle stream alive with heartbeat comments", async () => {
    const res = await openStream();
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let written = "";
    while (!written.includes("\n: ping")) {
      const { value, done } = await reader.read();
      if (done) {
        throw new Error("the stream ended before a heartbeat");
      }
      written += decoder.decode(value, { stream: true });
    }
    expect(written).toContain(`event: ${SSE_CAUGHT_UP}\ndata: {}\n\n`);
  });

  test("detaches the log subscriber when the client disconnects", async () => {
    const baseline = log.subscriberCount;

    const controller = new AbortController();
    await fetch(`${base}/api/events/stream`, { signal: controller.signal });
    await until(() => log.subscriberCount === baseline + 1, "the stream to subscribe");

    controller.abort();
    await until(() => log.subscriberCount === baseline, "the stream to unsubscribe");
  });

  test("close() ends an open stream instead of waiting for it", async () => {
    const iter = frames(await openStream());
    await appended(Counted.create({ n: 0 }));
    await take(iter, 1);

    await server.close();
    await expect(fetch(`${base}/api/health`)).rejects.toThrow();
  });
});

describe("stelis.ListProcessManagers", () => {
  test("reflects an instance spawned by an appended trigger", async () => {
    await appended(Started.create({}));

    const [instance] = await processManagers((list) => list.length > 0);
    expect(instance).toMatchObject({ name: "watched", status: "running", startedAtPosition: 1 });
  });

  test("waiting on an instance the router has never seen is a 404", async () => {
    const res = await fetch(`${base}/api/process-managers/no-such-instance/wait`);
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
      "unknown_process_manager",
    );
  });
});

describe("stelis.ListInFlightCommands", () => {
  test("lists a command while its handler runs", async () => {
    const res = await fetch(`${base}/api/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "Stall", payload: {} }),
    });
    const { command: sent } = (await res.json()) as CommandReceipt;

    await expect
      .poll(async () => {
        const body = (await (await ask(base, ListInFlightCommands.name)).json()) as {
          commands: CommandInstance[];
        };
        return body.commands;
      })
      .toEqual([
        {
          commandId: sent.id,
          command: "Stall",
          status: "running",
          startedAtPosition: sent.position,
          runIds: [],
        },
      ]);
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
