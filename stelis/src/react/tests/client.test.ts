import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { envelope, MockEventSource } from "../../../test/helpers/mock-event-source.js";
import { StelisClient, StelisError, type StelisSnapshot } from "../client.js";

const realFetch = globalThis.fetch;

// Every response the client's two writes have to handle, keyed by path.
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

// The client batches with a microtask under Node (no `requestAnimationFrame`),
// so one turn of the event loop is a flush.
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

    // The subscribe-time snapshot, then exactly one for the whole burst.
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

    // What a reconnect whose `Last-Event-ID` did not take effect would send.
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

  test("close ends the connection", () => {
    client.subscribe(() => {});
    const source = MockEventSource.last;
    client.close();

    expect(source.closed).toBe(true);
  });

  // React's development double-mount closes the provider's client and then
  // subscribes to the same instance again.
  test("subscribing after close reopens, keeping what was already folded", async () => {
    client.subscribe(() => {});
    MockEventSource.last.deliver(envelope(1, "A"));
    await flush();
    client.close();

    client.subscribe((snapshot) => snapshots.push(snapshot));
    expect(MockEventSource.instances).toHaveLength(2);
    expect(snapshots[0]!.events.map((e) => e.type)).toEqual(["A"]);

    // The reopened stream replays from the start; the overlap is still dropped.
    MockEventSource.last.deliver(envelope(1, "A"), envelope(2, "B"));
    await flush();
    expect(snapshots.at(-1)!.events.map((e) => e.type)).toEqual(["A", "B"]);
  });
});

describe("send", () => {
  test("posts the command to /api/commands tagged with the provider's app", async () => {
    const seen: { path: string; body: unknown }[] = [];
    stubFetch((path, body) => {
      seen.push({ path, body });
      return json(200, { ...envelope(3, "Summarize"), kind: "command" });
    });

    const sent = await client.send({ kind: "command", type: "Summarize", payload: {} });

    expect(seen).toEqual([
      { path: "/api/commands", body: { type: "Summarize", payload: {}, origin: "ui:issues" } },
    ]);
    expect(sent.kind).toBe("command");
    expect(sent.timestamp).toBeInstanceOf(Date);
  });

  test("`await: true` posts to ?await=1 and revives the outcome's envelopes", async () => {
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

    const outcome = await client.send(
      { kind: "command", type: "Summarize", payload: {} },
      { await: true },
    );

    expect(seen).toBe("http://stelis.test/api/commands?await=1");
    expect(outcome).toMatchObject({ status: "rejected", reason: "still being extracted" });
    expect(outcome.command.timestamp).toBeInstanceOf(Date);
  });
});

describe("emit", () => {
  test("posts the event tagged with the provider's app", async () => {
    const seen: { path: string; body: unknown }[] = [];
    stubFetch((path, body) => {
      seen.push({ path, body });
      return json(200, { ...envelope(7, "IssueReady"), payload: { n: 1 } });
    });

    const appended = await client.emit({ type: "IssueReady", payload: { n: 1 } });

    expect(seen).toEqual([
      {
        path: "/api/events",
        body: { type: "IssueReady", payload: { n: 1 }, origin: "ui:issues" },
      },
    ]);
    expect(appended.position).toBe(7);
    expect(appended.timestamp).toBeInstanceOf(Date);
  });

  test("an explicit origin wins", async () => {
    const seen: unknown[] = [];
    stubFetch((_path, body) => {
      seen.push(body);
      return json(200, envelope(1, "IssueReady"));
    });

    await client.emit({ type: "IssueReady", payload: {} }, { origin: "ui:other" });

    expect((seen[0] as { origin: string }).origin).toBe("ui:other");
  });

  test("a client with no app name emits a bare ui origin", async () => {
    const seen: unknown[] = [];
    stubFetch((_path, body) => {
      seen.push(body);
      return json(200, envelope(1, "IssueReady"));
    });

    await new StelisClient({ url: "http://stelis.test" }).emit({ type: "IssueReady", payload: {} });

    expect((seen[0] as { origin: string }).origin).toBe("ui");
  });

  test("rejects a 400 with the server's zod issues", async () => {
    const issues = [{ code: "invalid_type", path: ["n"], message: "Expected number" }];
    stubFetch(() =>
      json(400, {
        error: {
          code: "invalid_payload",
          message: 'Invalid payload for event "IssueReady".',
          details: issues,
        },
      }),
    );

    const rejection = await client.emit({ type: "IssueReady", payload: {} }).then(
      () => undefined,
      (err: unknown) => err,
    );

    expect(rejection).toBeInstanceOf(StelisError);
    const err = rejection as StelisError;
    expect(err.status).toBe(400);
    expect(err.code).toBe("invalid_payload");
    expect(err.message).toContain("IssueReady");
    expect(err.details).toEqual(issues);
  });

  test("rejects a response with no error envelope", async () => {
    stubFetch(() => new Response("", { status: 500 }));

    await expect(client.emit({ type: "IssueReady", payload: {} })).rejects.toMatchObject({
      status: 500,
      code: "unknown",
    });
  });
});

describe("succeed", () => {
  test("posts the completion data to the task's success endpoint", async () => {
    const seen: { path: string; body: unknown }[] = [];
    stubFetch((path, body) => {
      seen.push({ path, body });
      return json(200, { orphaned: false });
    });

    const result = await client.succeed("ask/1", { answers: { why: "because" } });

    expect(seen).toEqual([
      { path: "/api/tasks/ask%2F1/success", body: { data: { answers: { why: "because" } } } },
    ]);
    expect(result).toEqual({ orphaned: false });
  });

  test("rejects a 400 with the server's zod issues", async () => {
    const issues = [{ code: "invalid_type", path: ["answers"], message: "Required" }];
    stubFetch(() =>
      json(400, {
        error: {
          code: "invalid_completion_data",
          message: "Completion data is invalid.",
          details: issues,
        },
      }),
    );

    await expect(client.succeed("t-1")).rejects.toMatchObject({
      status: 400,
      code: "invalid_completion_data",
      details: issues,
    });
  });
});
