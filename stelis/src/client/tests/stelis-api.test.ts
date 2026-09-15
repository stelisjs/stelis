import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, expectTypeOf, test, vi } from "vitest";
import { z } from "zod";
import { DEFAULT_PORT } from "../../config/config.js";
import { event } from "../../event-store/event.js";
import { StelisError } from "../http.js";
import { emit, emitAll, readEvents, readLastEvent, resolveStelisUrl, send } from "../stelis-api.js";

const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), "../../../test/fixtures");
const fixture = (name: string) => resolve(fixtures, name);

const Tick = event("Tick", z.object({ n: z.number() }));
const Noted = event("Noted", z.object({ line: z.string() }));

const realFetch = globalThis.fetch;
const realEntry = process.argv[1];

// Every request the calls under test make, and the answer each one got.
interface Call {
  url: string;
  method: string;
  body: unknown;
}

let calls: Call[];

function stubFetch(responder: (call: Call) => Response): void {
  calls = [];
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: Call = {
      url: String(input),
      method: init?.method ?? "GET",
      body: init?.body === undefined ? undefined : JSON.parse(String(init.body)),
    };
    calls.push(call);
    return responder(call);
  }) as typeof fetch;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function envelope(type: string, payload: unknown, position = 1): unknown {
  return {
    id: "018f",
    type,
    payload,
    correlationId: "018f",
    origin: "script:tick.ts",
    timestamp: "2026-01-01T00:00:00.000Z",
    position,
    streamId: "$all",
  };
}

beforeEach(() => {
  vi.stubEnv("STELIS_URL", "http://stelis.test");
  process.argv[1] = "/project/scripts/tick.ts";
});

afterEach(() => {
  globalThis.fetch = realFetch;
  process.argv[1] = realEntry!;
  vi.unstubAllEnvs();
});

describe("resolveStelisUrl", () => {
  test("prefers STELIS_URL, without a trailing slash", async () => {
    vi.stubEnv("STELIS_URL", "http://env:9999/");

    expect(await resolveStelisUrl(fixture("valid"))).toBe("http://env:9999");
  });

  test("falls back to the port the project's config serves on", async () => {
    vi.stubEnv("STELIS_URL", "");

    expect(await resolveStelisUrl(fixture("valid"))).toBe("http://localhost:4321");
  });

  test("falls back to the default port outside a project", async () => {
    vi.stubEnv("STELIS_URL", "");

    expect(await resolveStelisUrl(fixture("no-such-project"))).toBe(
      `http://localhost:${DEFAULT_PORT}`,
    );
  });
});

describe("send", () => {
  test("posts the command to /api/commands, tagged with the script's name", async () => {
    stubFetch(() => json(200, { ...envelope("Summarize", {}), kind: "command" }));

    const sent = await send({ kind: "command", type: "Summarize", payload: {} });

    expect(calls).toEqual([
      {
        url: "http://stelis.test/api/commands",
        method: "POST",
        body: { type: "Summarize", payload: {}, origin: "script:tick.ts" },
      },
    ]);
    expect(sent.kind).toBe("command");
  });

  test("`await: true` posts to ?await=1 and revives every envelope in the outcome", async () => {
    stubFetch(() =>
      json(200, {
        command: { ...envelope("Summarize", {}), kind: "command" },
        status: "done",
        caused: [envelope("Noted", { line: "x" }, 2)],
      }),
    );

    const outcome = await send(
      { kind: "command", type: "Summarize", payload: {} },
      { await: true },
    );

    expect(calls[0]!.url).toBe("http://stelis.test/api/commands?await=1");
    expect(outcome.status).toBe("done");
    expect(outcome.command.timestamp).toBeInstanceOf(Date);
    expect(outcome.caused[0]!.timestamp).toBeInstanceOf(Date);
  });
});

describe("emit", () => {
  test("posts the event to the resolved server, tagged with the script's name", async () => {
    stubFetch(() => json(200, envelope("Tick", { n: 3 })));

    const appended = await emit(Tick.create({ n: 3 }));

    expect(calls).toEqual([
      {
        url: "http://stelis.test/api/events",
        method: "POST",
        body: { type: "Tick", payload: { n: 3 }, origin: "script:tick.ts" },
      },
    ]);
    expect(appended.position).toBe(1);
    expect(appended.timestamp).toBeInstanceOf(Date);
  });

  test("an explicit origin and url win", async () => {
    stubFetch(() => json(200, envelope("Tick", { n: 1 })));

    await emit(Tick.create({ n: 1 }), { origin: "timer", url: "http://elsewhere:1111" });

    expect(calls[0]).toMatchObject({
      url: "http://elsewhere:1111/api/events",
      body: { origin: "timer" },
    });
  });

  test("belongs to the run the spawning host named in the environment", async () => {
    vi.stubEnv("STELIS_TASK_ID", "t-1");
    vi.stubEnv("STELIS_CORRELATION_ID", "c-1");
    stubFetch(() => json(200, envelope("Tick", { n: 1 })));

    await emit(Tick.create({ n: 1 }));

    expect(calls[0]!.body).toEqual({
      type: "Tick",
      payload: { n: 1 },
      origin: "script:tick.ts",
      taskId: "t-1",
      correlationId: "c-1",
    });
  });

  test("a script nothing spawned names no run", async () => {
    stubFetch(() => json(200, envelope("Tick", { n: 1 })));

    await emit(Tick.create({ n: 1 }));

    expect(calls[0]!.body).toEqual({
      type: "Tick",
      payload: { n: 1 },
      origin: "script:tick.ts",
    });
  });

  test("an explicit run wins, and `null` appends a story of its own", async () => {
    vi.stubEnv("STELIS_TASK_ID", "t-1");
    vi.stubEnv("STELIS_CORRELATION_ID", "c-1");
    stubFetch(() => json(200, envelope("Tick", { n: 1 })));

    await emit(Tick.create({ n: 1 }), { run: { taskId: "t-2" } });
    await emit(Tick.create({ n: 2 }), { run: null });

    expect(calls[0]!.body).toMatchObject({ taskId: "t-2" });
    expect(calls[0]!.body).not.toHaveProperty("correlationId");
    expect(calls[1]!.body).toEqual({
      type: "Tick",
      payload: { n: 2 },
      origin: "script:tick.ts",
    });
  });

  test("rejects with the server's code and zod issues", async () => {
    const issues = [{ code: "invalid_type", path: ["n"], message: "Expected number" }];
    stubFetch(() =>
      json(400, {
        error: {
          code: "invalid_payload",
          message: 'Invalid payload for event "Tick".',
          details: issues,
        },
      }),
    );

    const rejection = await emit({ type: "Tick", payload: {} }).then(
      () => undefined,
      (err: unknown) => err,
    );

    expect(rejection).toBeInstanceOf(StelisError);
    expect(rejection).toMatchObject({ status: 400, code: "invalid_payload", details: issues });
  });

  test("blames the caller for a payload that cannot be encoded", async () => {
    stubFetch(() => json(200, envelope("Tick", {})));
    const circular: Record<string, unknown> = {};
    circular["self"] = circular;

    await expect(emit({ type: "Tick", payload: circular })).rejects.toThrow(/circular/i);
    expect(calls).toEqual([]);
  });

  test("says which server it could not reach", async () => {
    globalThis.fetch = vi.fn(() => Promise.reject(new TypeError("fetch failed"))) as typeof fetch;

    await expect(emit(Tick.create({ n: 1 }))).rejects.toThrow(
      /Cannot reach the Stelis server at http:\/\/stelis\.test/,
    );
  });
});

describe("emitAll", () => {
  test("posts the batch as one request and answers in argument order", async () => {
    stubFetch(() =>
      json(200, [envelope("Tick", { n: 1 }, 4), envelope("Noted", { line: "hi" }, 5)]),
    );

    const [tick, noted] = await emitAll([Tick.create({ n: 1 }), Noted.create({ line: "hi" })]);

    expect(calls).toEqual([
      {
        url: "http://stelis.test/api/events",
        method: "POST",
        body: [
          { type: "Tick", payload: { n: 1 }, origin: "script:tick.ts" },
          { type: "Noted", payload: { line: "hi" }, origin: "script:tick.ts" },
        ],
      },
    ]);
    expect([tick.position, noted.position]).toEqual([4, 5]);
    expect(tick.payload.n).toBe(1);
    expect(noted.payload.line).toBe("hi");
    expect(tick.timestamp).toBeInstanceOf(Date);
  });

  test("stamps an explicit origin on every event, and the url wins", async () => {
    stubFetch(() => json(200, [envelope("Tick", { n: 1 })]));

    await emitAll([Tick.create({ n: 1 })], { origin: "timer", url: "http://elsewhere:1111" });

    expect(calls[0]).toMatchObject({
      url: "http://elsewhere:1111/api/events",
      body: [{ origin: "timer" }],
    });
  });

  test("attributes every event in the batch to the run in the environment", async () => {
    vi.stubEnv("STELIS_TASK_ID", "t-1");
    vi.stubEnv("STELIS_CORRELATION_ID", "c-1");
    stubFetch(() =>
      json(200, [envelope("Tick", { n: 1 }, 4), envelope("Noted", { line: "hi" }, 5)]),
    );

    await emitAll([Tick.create({ n: 1 }), Noted.create({ line: "hi" })]);

    expect(calls[0]!.body).toEqual([
      {
        type: "Tick",
        payload: { n: 1 },
        origin: "script:tick.ts",
        taskId: "t-1",
        correlationId: "c-1",
      },
      {
        type: "Noted",
        payload: { line: "hi" },
        origin: "script:tick.ts",
        taskId: "t-1",
        correlationId: "c-1",
      },
    ]);
  });

  test("an empty batch appends nothing and asks nothing of the server", async () => {
    stubFetch(() => json(200, []));

    expect(await emitAll([])).toEqual([]);
    expect(calls).toEqual([]);
  });

  test("rejects with the server's code and zod issues", async () => {
    const issues = [{ code: "invalid_type", path: ["n"], message: "Expected number" }];
    stubFetch(() =>
      json(400, {
        error: {
          code: "invalid_payload",
          message: 'Invalid payload for event "Tick" at index 1.',
          details: issues,
        },
      }),
    );

    const rejection = await emitAll([
      { type: "Noted", payload: { line: "hi" } },
      { type: "Tick", payload: {} },
    ]).then(
      () => undefined,
      (err: unknown) => err,
    );

    expect(rejection).toBeInstanceOf(StelisError);
    expect(rejection).toMatchObject({ status: 400, code: "invalid_payload", details: issues });
  });
});

describe("readEvents", () => {
  test("reads the whole log when no type is named", async () => {
    stubFetch(() => json(200, { events: [envelope("Tick", { n: 1 })] }));

    const events = await readEvents();

    expect(calls[0]!.url).toBe("http://stelis.test/api/events");
    expect(events[0]!.timestamp).toBeInstanceOf(Date);
  });

  test("filters by one definition, by several, and by a bare type name", async () => {
    stubFetch(() => json(200, { events: [] }));

    await readEvents(Tick);
    await readEvents([Tick, Noted]);
    await readEvents("Tick");

    expect(calls.map((call) => call.url)).toEqual([
      "http://stelis.test/api/events?types=Tick",
      "http://stelis.test/api/events?types=Tick&types=Noted",
      "http://stelis.test/api/events?types=Tick",
    ]);
  });

  test("reads from a position", async () => {
    stubFetch(() => json(200, { events: [] }));

    await readEvents(Tick, { from: 12 });

    expect(calls[0]!.url).toBe("http://stelis.test/api/events?from=12&types=Tick");
  });

  test("a url given with a trailing slash still joins into one path", async () => {
    stubFetch(() => json(200, { events: [] }));

    await readEvents(Tick, { url: "http://elsewhere:1111/" });

    expect(calls[0]!.url).toBe("http://elsewhere:1111/api/events?types=Tick");
  });

  test("types the payloads of the definitions it was given", async () => {
    stubFetch(() => json(200, { events: [envelope("Tick", { n: 7 })] }));

    const ticks = await readEvents(Tick);

    expect(ticks.at(-1)?.payload.n).toBe(7);
  });
});

describe("readLastEvent", () => {
  test("requests one typed event and revives its timestamp", async () => {
    stubFetch(() => json(200, { event: envelope("Tick", { n: 7 }, 12) }));

    const tick = await readLastEvent(Tick);

    expect(calls).toEqual([
      { url: "http://stelis.test/api/events/last?type=Tick", method: "GET", body: undefined },
    ]);
    expect(tick?.payload.n).toBe(7);
    expect(tick?.position).toBe(12);
    expect(tick?.timestamp).toBeInstanceOf(Date);
    expectTypeOf(tick?.payload).toEqualTypeOf<{ n: number } | undefined>();
  });

  test("returns undefined when no event matches", async () => {
    stubFetch(() => json(200, { event: null }));
    expect(await readLastEvent(Tick)).toBeUndefined();
  });

  test("encodes bare type names and accepts a URL override", async () => {
    stubFetch(() => json(200, { event: null }));
    const result = await readLastEvent("setting/a & b", { url: "http://elsewhere:1111/" });
    expect(calls[0]!.url).toBe("http://elsewhere:1111/api/events/last?type=setting%2Fa+%26+b");
    expectTypeOf(result?.payload).toBeUnknown();
  });

  test("propagates server errors", async () => {
    stubFetch(() => json(400, { error: { code: "invalid_type", message: "Invalid type" } }));
    await expect(readLastEvent("")).rejects.toMatchObject({ status: 400, code: "invalid_type" });
  });
});
