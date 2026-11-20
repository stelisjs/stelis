import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { envelope, MockEventSource } from "../../../test/helpers/mock-event-source.js";
import { StelisClient, StelisError, type StelisSnapshot } from "../client.js";

const realFetch = globalThis.fetch;

function stubFetch(responder: (path: string, body: unknown) => Response): void {
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    return responder(path, init?.body === undefined ? undefined : JSON.parse(String(init.body)));
  }) as typeof fetch;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

let client: StelisClient;
let snapshots: StelisSnapshot[];

beforeEach(() => {
  MockEventSource.install();
  client = new StelisClient({ url: "http://stelis.test/", app: "issues" });
  snapshots = [];
});

afterEach(() => {
  client.close();
  globalThis.fetch = realFetch;
});

describe("the terminals stream", () => {
  const live = { runId: "run-1", status: "running" as const };

  test("shares one connection, hands late subscribers the last snapshot, and closes with the last", () => {
    const first: unknown[] = [];
    const second: unknown[] = [];
    const stopFirst = client.subscribeTerminals((terminals) => first.push(terminals));
    MockEventSource.terminals.publish({ terminals: [live] });
    const stopSecond = client.subscribeTerminals((terminals) => second.push(terminals));

    expect(MockEventSource.instances).toHaveLength(1);
    expect(MockEventSource.terminals.url).toBe("http://stelis.test/api/terminals/stream");
    expect(first).toEqual([[], [live]]);
    expect(second).toEqual([[live]]);

    stopFirst();
    expect(MockEventSource.terminals.closed).toBe(false);
    stopSecond();
    expect(MockEventSource.terminals.closed).toBe(true);
  });

  test("reads as empty while disconnected", () => {
    const seen: unknown[] = [];
    client.subscribeTerminals((terminals) => seen.push(terminals));
    MockEventSource.terminals.publish({ terminals: [live] });
    MockEventSource.terminals.dispatchEvent(new Event("error"));
    expect(seen.at(-1)).toEqual([]);
  });
});

describe("the shared stream", () => {
  test("opens one connection however many projections subscribe", () => {
    client.subscribe(() => {});
    client.subscribe(() => {});
    expect(MockEventSource.instances).toHaveLength(1);
    expect(MockEventSource.last.url).toBe("http://stelis.test/api/events/stream");
  });

  test("asks for commands on the wire only when told to", () => {
    const both = new StelisClient({ url: "http://stelis.test", kinds: ["event", "command"] });
    both.subscribe(() => {});
    expect(MockEventSource.last.url).toBe(
      "http://stelis.test/api/events/stream?kinds=event&kinds=command",
    );
    both.close();
  });

  test("asks for the UI's snapshot and hands its states to every listener with the entries after it", async () => {
    const ui = new StelisClient({ url: "http://stelis.test", snapshot: "./ui/app" });
    ui.subscribe((snapshot) => snapshots.push(snapshot));
    expect(MockEventSource.last.url).toBe(
      "http://stelis.test/api/events/stream?snapshot=.%2Fui%2Fapp",
    );

    MockEventSource.last.snapshot(5, { page: { count: 2 } });
    MockEventSource.last.deliver(envelope(5, "Old"), envelope(6, "New"));
    await flush();

    expect(snapshots.at(-1)!.start).toEqual({ position: 5, states: { page: { count: 2 } } });
    expect(snapshots.at(-1)!.events.map((e) => e.type)).toEqual(["New"]);
    ui.close();
  });

  test("reopens after what it already holds, without asking for the snapshot again", async () => {
    const ui = new StelisClient({ url: "http://stelis.test", snapshot: "./ui/app" });
    ui.subscribe(() => {});
    MockEventSource.last.snapshot(5, { page: {} });
    MockEventSource.last.deliver(envelope(6, "New"));
    await flush();
    ui.close();

    ui.subscribe(() => {});
    expect(MockEventSource.last.url).toBe("http://stelis.test/api/events/stream?from=6");
    ui.close();
  });

  test("hands a late subscriber the events it missed", async () => {
    client.subscribe(() => {});
    MockEventSource.last.deliver(envelope(1, "A"), envelope(2, "B"));
    await flush();

    client.subscribe((snapshot) => snapshots.push(snapshot));
    expect(snapshots[0]!.events.map((e) => e.type)).toEqual(["A", "B"]);
  });

  test("notifies once for a burst of history events", async () => {
    client.subscribe((snapshot) => snapshots.push(snapshot));
    MockEventSource.last.deliver(...Array.from({ length: 50 }, (_, i) => envelope(i + 1, "A")));
    await flush();

    expect(snapshots).toHaveLength(2);
    expect(snapshots[1]!.events).toHaveLength(50);
  });

  test("keeps the log in arrival order", async () => {
    client.subscribe((snapshot) => snapshots.push(snapshot));
    MockEventSource.last.deliver(envelope(1, "A"), envelope(2, "B"), envelope(3, "C"));
    await flush();

    expect(snapshots.at(-1)!.events.map((e) => e.type)).toEqual(["A", "B", "C"]);
  });

  test("revives the envelope timestamp as a Date", async () => {
    client.subscribe((snapshot) => snapshots.push(snapshot));
    MockEventSource.last.deliver(envelope(1, "A"));
    await flush();

    expect(snapshots.at(-1)!.events[0]!.timestamp).toBeInstanceOf(Date);
  });

  test("catchingUp is true until the server says it has gone live", async () => {
    client.subscribe((snapshot) => snapshots.push(snapshot));
    MockEventSource.last.deliver(envelope(1, "A"));
    await flush();
    expect(snapshots.at(-1)!.catchingUp).toBe(true);

    MockEventSource.last.caughtUp();
    await flush();
    expect(snapshots.at(-1)!.catchingUp).toBe(false);
  });

  test("drops a replayed event a resumed stream repeats", async () => {
    client.subscribe((snapshot) => snapshots.push(snapshot));
    MockEventSource.last.deliver(envelope(1, "A"), envelope(2, "B"));
    await flush();

    MockEventSource.last.deliver(envelope(1, "A"), envelope(2, "B"), envelope(3, "C"));
    await flush();

    expect(snapshots.at(-1)!.events.map((e) => e.type)).toEqual(["A", "B", "C"]);
  });

  test("an unsubscribed projection stops hearing about events", async () => {
    const unsubscribe = client.subscribe((snapshot) => snapshots.push(snapshot));
    unsubscribe();
    MockEventSource.last.deliver(envelope(1, "A"));
    await flush();

    expect(snapshots).toHaveLength(1);
  });

  test("a throwing projection is reported and the others still hear every event", async () => {
    const reported = vi.fn();
    vi.stubGlobal("reportError", reported);
    const broken = new Error("bad fold");
    const unsubscribe = client.subscribe(() => {
      throw broken;
    });
    client.subscribe((snapshot) => snapshots.push(snapshot));
    MockEventSource.last.deliver(envelope(1, "A"));
    await flush();
    vi.unstubAllGlobals();

    expect(reported.mock.calls).toEqual([[broken], [broken]]);
    expect(snapshots.at(-1)?.events.map((event) => event.type)).toEqual(["A"]);
    expect(typeof unsubscribe).toBe("function");
  });

  test("close ends the connection", () => {
    client.subscribe(() => {});
    const source = MockEventSource.last;
    client.close();

    expect(source.closed).toBe(true);
  });

  test("subscribing after close reopens, keeping what was already folded", async () => {
    client.subscribe(() => {});
    MockEventSource.last.deliver(envelope(1, "A"));
    await flush();
    client.close();

    client.subscribe((snapshot) => snapshots.push(snapshot));
    expect(MockEventSource.instances).toHaveLength(2);
    expect(snapshots[0]!.events.map((e) => e.type)).toEqual(["A"]);

    MockEventSource.last.deliver(envelope(1, "A"), envelope(2, "B"));
    await flush();
    expect(snapshots.at(-1)!.events.map((e) => e.type)).toEqual(["A", "B"]);
  });
});

describe("send", () => {
  test("posts the command to /api/commands tagged with the provider's app and returns the receipt", async () => {
    const seen: { path: string; body: unknown }[] = [];
    stubFetch((path, body) => {
      seen.push({ path, body });
      return json(200, {
        command: { ...envelope(3, "Summarize"), kind: "command" },
        handled: true,
      });
    });

    const { command, handled } = await client.send(
      { kind: "command", type: "Summarize", payload: {} },
      { await: false },
    );

    expect(seen).toEqual([
      { path: "/api/commands", body: { type: "Summarize", payload: {}, origin: "ui:issues" } },
    ]);
    expect(command.kind).toBe("command");
    expect(command.timestamp).toBeInstanceOf(Date);
    expect(handled).toBe(true);
  });

  test("waits by posting to ?await=1 and revives the outcome's envelopes", async () => {
    let seen = "";
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      seen = String(input);
      return json(200, {
        command: { ...envelope(3, "Summarize"), kind: "command" },
        status: "rejected",
        reason: "still being extracted",
        caused: [],
      });
    }) as typeof fetch;

    const outcome = await client.send({ kind: "command", type: "Summarize", payload: {} });

    expect(seen).toBe("http://stelis.test/api/commands?await=1");
    expect(outcome).toMatchObject({ status: "rejected", reason: "still being extracted" });
    expect(outcome.command.timestamp).toBeInstanceOf(Date);
  });

  test("an explicit origin wins", async () => {
    const seen: unknown[] = [];
    stubFetch((_path, body) => {
      seen.push(body);
      return json(200, {
        command: { ...envelope(1, "Summarize"), kind: "command" },
        handled: true,
      });
    });

    await client.send(
      { kind: "command", type: "Summarize", payload: {} },
      { origin: "ui:other", await: false },
    );

    expect((seen[0] as { origin: string }).origin).toBe("ui:other");
  });

  test("a client with no app name sends a bare ui origin", async () => {
    const seen: unknown[] = [];
    stubFetch((_path, body) => {
      seen.push(body);
      return json(200, {
        command: { ...envelope(1, "Summarize"), kind: "command" },
        handled: true,
      });
    });

    await new StelisClient({ url: "http://stelis.test" }).send(
      { kind: "command", type: "Summarize", payload: {} },
      { await: false },
    );

    expect((seen[0] as { origin: string }).origin).toBe("ui");
  });

  test("rejects a 400 with the server's zod issues", async () => {
    const issues = [{ code: "invalid_type", path: ["n"], message: "Expected number" }];
    stubFetch(() =>
      json(400, {
        error: {
          code: "invalid_payload",
          message: 'Invalid payload for command "Summarize".',
          details: issues,
        },
      }),
    );

    const rejection = await client.send({ kind: "command", type: "Summarize", payload: {} }).then(
      () => undefined,
      (err: unknown) => err,
    );

    expect(rejection).toBeInstanceOf(StelisError);
    const err = rejection as StelisError;
    expect(err.status).toBe(400);
    expect(err.code).toBe("invalid_payload");
    expect(err.message).toContain("Summarize");
    expect(err.details).toEqual(issues);
  });

  test("rejects a response with no error envelope", async () => {
    stubFetch(() => new Response("", { status: 500 }));

    await expect(
      client.send({ kind: "command", type: "Summarize", payload: {} }),
    ).rejects.toMatchObject({ status: 500, code: "unknown" });
  });
});
