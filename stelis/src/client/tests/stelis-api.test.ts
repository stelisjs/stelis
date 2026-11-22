import {
  afterEach,
  beforeEach,
  describe,
  expect,
  expectTypeOf,
  test,
  vi,
} from "vite-plus/test";
import { z } from "zod";
import { DEFAULT_PORT } from "../../core/config/services/config.js";
import { event } from "../../core/eventsourcing/definitions/event.js";
import { readLastEvent } from "../stelis-api.js";

const Tick = event("Tick", z.object({ n: z.number() }));

const realFetch = globalThis.fetch;

interface Call {
  url: string;
  method: string;
  body: unknown;
}

let calls: Call[];

function stubFetch(responder: (call: Call) => Response): void {
  calls = [];
  globalThis.fetch = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const call: Call = {
        url: String(input),
        method: init?.method ?? "GET",
        body:
          init?.body === undefined ? undefined : JSON.parse(String(init.body)),
      };
      calls.push(call);
      return responder(call);
    },
  ) as typeof fetch;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function envelope(
  type: string,
  payload: unknown,
  position = 1,
): Record<string, unknown> {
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
});

afterEach(() => {
  globalThis.fetch = realFetch;
  vi.unstubAllEnvs();
});

describe("readLastEvent", () => {
  test("requests one typed event and revives its timestamp", async () => {
    stubFetch(() => json(200, { event: envelope("Tick", { n: 7 }, 12) }));

    const tick = await readLastEvent(Tick);

    expect(calls).toEqual([
      {
        url: "http://stelis.test/api/events/last?type=Tick",
        method: "GET",
        body: undefined,
      },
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
    const result = await readLastEvent("setting/a & b", {
      url: "http://elsewhere:1111/",
    });
    expect(calls[0]!.url).toBe(
      "http://elsewhere:1111/api/events/last?type=setting%2Fa+%26+b",
    );
    expectTypeOf(result?.payload).toBeUnknown();
  });

  test("asks STELIS_URL, without a trailing slash, or else the default port", async () => {
    stubFetch(() => json(200, { event: null }));

    vi.stubEnv("STELIS_URL", "http://env:9999/");
    await readLastEvent(Tick);
    vi.stubEnv("STELIS_URL", "");
    await readLastEvent(Tick);

    expect(calls.map((call) => call.url)).toEqual([
      "http://env:9999/api/events/last?type=Tick",
      `http://localhost:${DEFAULT_PORT}/api/events/last?type=Tick`,
    ]);
  });

  test("says which server it could not reach", async () => {
    globalThis.fetch = vi.fn(() =>
      Promise.reject(new TypeError("fetch failed")),
    ) as typeof fetch;

    await expect(readLastEvent(Tick)).rejects.toThrow(
      /Cannot reach the Stelis server at http:\/\/stelis\.test/,
    );
  });

  test("propagates server errors", async () => {
    stubFetch(() =>
      json(400, { error: { code: "invalid_type", message: "Invalid type" } }),
    );
    await expect(readLastEvent("")).rejects.toMatchObject({
      status: 400,
      code: "invalid_type",
    });
  });
});
