import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";
import {
  envelope,
  MockWebSocket,
} from "../../../test/helpers/mock-web-socket.js";
import { tokenProtocol } from "../../shared/live-stream.js";
import { StelisClient, StelisError, type StelisSnapshot } from "../client.js";

const realFetch = globalThis.fetch;

function stubFetch(responder: (path: string, body: unknown) => Response): void {
  globalThis.fetch = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      return responder(
        path,
        init?.body === undefined ? undefined : JSON.parse(String(init.body)),
      );
    },
  ) as typeof fetch;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const flush = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 0));

let client: StelisClient;
let snapshots: StelisSnapshot[];

beforeEach(() => {
  MockWebSocket.install();
  client = new StelisClient({ url: "http://stelis.test/", app: "issues" });
  snapshots = [];
});

afterEach(() => {
  client.close();
  globalThis.fetch = realFetch;
});

describe("the terminals list", () => {
  const live = { runId: "run-1", status: "running" as const };

  test("is asked for on the stream's connection, hands late subscribers the last list, and is dropped with the last", async () => {
    const first: unknown[] = [];
    const second: unknown[] = [];
    const stopFirst = client.subscribeTerminals((terminals) =>
      first.push(terminals),
    );
    await flush();
    MockWebSocket.watching.terminals([live]);
    const stopSecond = client.subscribeTerminals((terminals) =>
      second.push(terminals),
    );

    expect(MockWebSocket.instances).toHaveLength(1);
    expect(MockWebSocket.last.requests).toEqual([
      { type: "terminals", watch: true },
    ]);
    expect(first).toEqual([[], [live]]);
    expect(second).toEqual([[live]]);

    stopFirst();
    expect(MockWebSocket.last.watchesTerminals).toBe(true);
    stopSecond();
    expect(MockWebSocket.last.watchesTerminals).toBe(false);
    expect(MockWebSocket.last.closed).toBe(false);
  });

  test("is not asked for by a page that only folds events", async () => {
    client.subscribe(() => {});
    await flush();
    expect(MockWebSocket.last.requests).toEqual([]);
  });

  test("reads as empty while disconnected and is asked for again on reconnect", async () => {
    vi.useFakeTimers();
    try {
      const seen: unknown[] = [];
      client.subscribeTerminals((terminals) => seen.push(terminals));
      await vi.advanceTimersByTimeAsync(0);
      MockWebSocket.watching.terminals([live]);
      MockWebSocket.last.drop();
      expect(seen.at(-1)).toEqual([]);

      await vi.advanceTimersByTimeAsync(500);
      expect(MockWebSocket.instances).toHaveLength(2);
      expect(MockWebSocket.last.requests).toEqual([
        { type: "terminals", watch: true },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("the shared stream", () => {
  test("opens one connection however many projections subscribe", () => {
    client.subscribe(() => {});
    client.subscribe(() => {});
    expect(MockWebSocket.instances).toHaveLength(1);
    expect(MockWebSocket.last.url).toBe("ws://stelis.test/api/stream");
    expect(MockWebSocket.last.protocols).toEqual(["stelis"]);
  });

  test("opens a secure socket on an https API", () => {
    const secure = new StelisClient({ url: "https://stelis.test" });
    secure.subscribe(() => {});
    expect(MockWebSocket.last.url).toBe("wss://stelis.test/api/stream");
    secure.close();
  });

  test("asks for commands on the wire only when told to", () => {
    const both = new StelisClient({
      url: "http://stelis.test",
      kinds: ["event", "command"],
    });
    both.subscribe(() => {});
    expect(MockWebSocket.last.url).toBe(
      "ws://stelis.test/api/stream?kinds=event&kinds=command",
    );
    both.close();
  });

  test("asks for the UI's snapshot and hands its states to every listener with the entries after it", async () => {
    const ui = new StelisClient({
      url: "http://stelis.test",
      snapshot: "./ui/app",
    });
    ui.subscribe((snapshot) => snapshots.push(snapshot));
    expect(MockWebSocket.last.url).toBe(
      "ws://stelis.test/api/stream?snapshot=.%2Fui%2Fapp",
    );

    MockWebSocket.last.snapshot(5, { page: { count: 2 } });
    MockWebSocket.last.deliver(envelope(5, "Old"), envelope(6, "New"));
    await flush();

    expect(snapshots.at(-1)!.start).toEqual({
      position: 5,
      states: { page: { count: 2 } },
    });
    expect(snapshots.at(-1)!.events.map((e) => e.type)).toEqual(["New"]);
    ui.close();
  });

  test("reopens after what it already holds, without asking for the snapshot again", async () => {
    const ui = new StelisClient({
      url: "http://stelis.test",
      snapshot: "./ui/app",
    });
    ui.subscribe(() => {});
    MockWebSocket.last.snapshot(5, { page: {} });
    MockWebSocket.last.deliver(envelope(6, "New"));
    await flush();
    ui.close();

    ui.subscribe(() => {});
    expect(MockWebSocket.last.url).toBe("ws://stelis.test/api/stream?from=6");
    ui.close();
  });

  test("hands a late subscriber the events it missed", async () => {
    client.subscribe(() => {});
    MockWebSocket.last.deliver(envelope(1, "A"), envelope(2, "B"));
    await flush();

    client.subscribe((snapshot) => snapshots.push(snapshot));
    expect(snapshots[0]!.events.map((e) => e.type)).toEqual(["A", "B"]);
  });

  test("notifies once for a burst of history events", async () => {
    client.subscribe((snapshot) => snapshots.push(snapshot));
    MockWebSocket.last.deliver(
      ...Array.from({ length: 50 }, (_, i) => envelope(i + 1, "A")),
    );
    await flush();

    expect(snapshots).toHaveLength(2);
    expect(snapshots[1]!.events).toHaveLength(50);
  });

  test("keeps the log in arrival order", async () => {
    client.subscribe((snapshot) => snapshots.push(snapshot));
    MockWebSocket.last.deliver(
      envelope(1, "A"),
      envelope(2, "B"),
      envelope(3, "C"),
    );
    await flush();

    expect(snapshots.at(-1)!.events.map((e) => e.type)).toEqual([
      "A",
      "B",
      "C",
    ]);
  });

  test("revives the envelope timestamp as a Date", async () => {
    client.subscribe((snapshot) => snapshots.push(snapshot));
    MockWebSocket.last.deliver(envelope(1, "A"));
    await flush();

    expect(snapshots.at(-1)!.events[0]!.timestamp).toBeInstanceOf(Date);
  });

  test("catchingUp is true until the server says it has gone live", async () => {
    client.subscribe((snapshot) => snapshots.push(snapshot));
    MockWebSocket.last.deliver(envelope(1, "A"));
    await flush();
    expect(snapshots.at(-1)!.catchingUp).toBe(true);

    MockWebSocket.last.caughtUp();
    await flush();
    expect(snapshots.at(-1)!.catchingUp).toBe(false);
  });

  test("drops a replayed event a resumed stream repeats", async () => {
    client.subscribe((snapshot) => snapshots.push(snapshot));
    MockWebSocket.last.deliver(envelope(1, "A"), envelope(2, "B"));
    await flush();

    MockWebSocket.last.deliver(
      envelope(1, "A"),
      envelope(2, "B"),
      envelope(3, "C"),
    );
    await flush();

    expect(snapshots.at(-1)!.events.map((e) => e.type)).toEqual([
      "A",
      "B",
      "C",
    ]);
  });

  test("an unsubscribed projection stops hearing about events", async () => {
    const unsubscribe = client.subscribe((snapshot) =>
      snapshots.push(snapshot),
    );
    unsubscribe();
    MockWebSocket.last.deliver(envelope(1, "A"));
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
    MockWebSocket.last.deliver(envelope(1, "A"));
    await flush();
    vi.unstubAllGlobals();

    expect(reported.mock.calls).toEqual([[broken], [broken]]);
    expect(snapshots.at(-1)?.events.map((event) => event.type)).toEqual(["A"]);
    expect(typeof unsubscribe).toBe("function");
  });

  test("a dropped connection resumes from its last position, without a gap or a repeat", async () => {
    vi.useFakeTimers();
    try {
      client.subscribe((snapshot) => snapshots.push(snapshot));
      MockWebSocket.last.deliver(envelope(1, "A"), envelope(2, "B"));
      MockWebSocket.last.drop();

      await vi.advanceTimersByTimeAsync(500);
      expect(MockWebSocket.instances).toHaveLength(2);
      expect(MockWebSocket.last.url).toBe("ws://stelis.test/api/stream?from=2");

      MockWebSocket.last.deliver(envelope(2, "B"), envelope(3, "C"));
      await vi.advanceTimersByTimeAsync(0);
      expect(snapshots.at(-1)!.events.map((e) => e.type)).toEqual([
        "A",
        "B",
        "C",
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  test("retries a refused connection with a growing delay, and starts over once one opens", async () => {
    vi.useFakeTimers();
    try {
      MockWebSocket.refusing = true;
      client.subscribe(() => {});
      const opened = async (afterMs: number) => {
        const before = MockWebSocket.instances.length;
        await vi.advanceTimersByTimeAsync(afterMs - 1);
        expect(MockWebSocket.instances).toHaveLength(before);
        await vi.advanceTimersByTimeAsync(1);
        expect(MockWebSocket.instances).toHaveLength(before + 1);
      };
      await opened(500);
      await opened(1000);
      await opened(2000);

      MockWebSocket.refusing = false;
      await opened(4000);
      MockWebSocket.last.drop();
      await opened(500);
    } finally {
      vi.useRealTimers();
    }
  });

  test("close ends the connection", () => {
    client.subscribe(() => {});
    const source = MockWebSocket.last;
    client.close();

    expect(source.closed).toBe(true);
  });

  test("subscribing after close reopens, keeping what was already folded", async () => {
    client.subscribe(() => {});
    MockWebSocket.last.deliver(envelope(1, "A"));
    await flush();
    client.close();

    client.subscribe((snapshot) => snapshots.push(snapshot));
    expect(MockWebSocket.instances).toHaveLength(2);
    expect(snapshots[0]!.events.map((e) => e.type)).toEqual(["A"]);

    MockWebSocket.last.deliver(envelope(1, "A"), envelope(2, "B"));
    await flush();
    expect(snapshots.at(-1)!.events.map((e) => e.type)).toEqual(["A", "B"]);
  });
});

describe("the token", () => {
  test("travels as a subprotocol beside the stream's own", () => {
    const signed = new StelisClient({
      url: "http://stelis.test",
      token: "secret",
    });
    signed.subscribe(() => {});
    expect(MockWebSocket.last.protocols).toEqual([
      "stelis",
      tokenProtocol("secret"),
    ]);
    signed.close();
  });

  test("is read again from an async function on every connection", async () => {
    vi.useFakeTimers();
    let issued = 0;
    const signed = new StelisClient({
      url: "http://stelis.test",
      token: async () => `token-${++issued}`,
    });
    try {
      signed.subscribe(() => {});
      expect(MockWebSocket.instances).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(0);
      expect(MockWebSocket.last.protocols).toEqual([
        "stelis",
        tokenProtocol("token-1"),
      ]);

      MockWebSocket.last.drop();
      await vi.advanceTimersByTimeAsync(500);
      expect(MockWebSocket.last.protocols).toEqual([
        "stelis",
        tokenProtocol("token-2"),
      ]);
    } finally {
      signed.close();
      vi.useRealTimers();
    }
  });

  test("is not opened when the client closes while the token is on its way", async () => {
    let resolve!: (token: string) => void;
    const signed = new StelisClient({
      url: "http://stelis.test",
      token: () => new Promise<string>((done) => (resolve = done)),
    });
    signed.subscribe(() => {});
    signed.close();
    resolve("late");
    await flush();
    expect(MockWebSocket.instances).toHaveLength(0);
  });

  test("is sent as a bearer token with commands and queries", async () => {
    const seen: (string | null)[] = [];
    globalThis.fetch = vi.fn(
      async (_input: RequestInfo | URL, init?: RequestInit) => {
        seen.push(new Headers(init?.headers).get("authorization"));
        return json(200, {
          command: { ...envelope(3, "Summarize"), kind: "command" },
          caused: [],
        });
      },
    ) as typeof fetch;
    const signed = new StelisClient({
      url: "http://stelis.test",
      token: () => "secret",
    });

    await signed.send({ kind: "command", type: "Summarize", payload: {} });
    await signed.query({ kind: "query", type: "Read", payload: {} });

    expect(seen).toEqual(["Bearer secret", "Bearer secret"]);
  });

  test("opens a run's terminal socket with the token as a subprotocol, and only then", async () => {
    const signed = new StelisClient({
      url: "http://stelis.test",
      token: async () => "secret",
    });

    await signed.openSocket("/api/runs/run-1/terminal");
    expect(MockWebSocket.last.url).toBe(
      "ws://stelis.test/api/runs/run-1/terminal",
    );
    expect(MockWebSocket.last.protocols).toEqual([
      "stelis",
      tokenProtocol("secret"),
    ]);
    await client.openSocket("/api/runs/run-1/terminal");
    expect(MockWebSocket.last.protocols).toEqual([]);
  });

  test("is sent as a bearer token with a multipart upload", async () => {
    let seen: Headers | undefined;
    globalThis.fetch = vi.fn(
      async (_input: RequestInfo | URL, init?: RequestInit) => {
        seen = new Headers(init?.headers);
        return json(202, { messageId: "m1" });
      },
    ) as typeof fetch;
    const signed = new StelisClient({
      url: "http://stelis.test",
      token: "secret",
    });

    expect(
      await signed.postForm("/api/channels/c1/messages", new FormData()),
    ).toEqual({ messageId: "m1" });
    expect(seen?.get("authorization")).toBe("Bearer secret");
    expect(seen?.has("content-type")).toBe(false);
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
      {
        path: "/api/commands",
        body: { type: "Summarize", payload: {}, origin: "ui:issues" },
      },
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

    const outcome = await client.send({
      kind: "command",
      type: "Summarize",
      payload: {},
    });

    expect(seen).toBe("http://stelis.test/api/commands?await=1");
    expect(outcome).toMatchObject({
      status: "rejected",
      reason: "still being extracted",
    });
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
    const issues = [
      { code: "invalid_type", path: ["n"], message: "Expected number" },
    ];
    stubFetch(() =>
      json(400, {
        error: {
          code: "invalid_payload",
          message: 'Invalid payload for command "Summarize".',
          details: issues,
        },
      }),
    );

    const rejection = await client
      .send({ kind: "command", type: "Summarize", payload: {} })
      .then(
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
