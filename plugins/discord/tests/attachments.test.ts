import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import {
  buildEventRegistry,
  buildCommandRegistry,
  EventLog,
  stelisEvents,
  ReactionRouter,
  type CommandDef,
  type HandlerContext,
  type HandlerDef,
  type Envelope,
} from "stelisjs";
import { MemoryStore, testGetState, testLog } from "stelisjs/testing";
import { FileAttachmentStore } from "../../../stelis/dist/adapters/fs/attachment-store.js";
import {
  createDiscordPlugin,
  ImportMessage,
  MessageReceived,
  MessageImportFailed,
  FetchMessages,
  SendMessage,
} from "../config.js";
import { toPayload } from "../schemas.js";
import { remote } from "./helpers.js";

let dir: string;
let attachments: FileAttachmentStore;
let context: HandlerContext;
let events: Envelope[];
let controller: AbortController;
let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
const envelope = testLog();
const plugin = createDiscordPlugin({ token: "secret-token" });
const handlerFor = (trigger: CommandDef) =>
  plugin.handlers.find(
    (def): def is HandlerDef => def.trigger.name === trigger.name,
  )!;
const handler = handlerFor(ImportMessage);
const message = (id = "100", files = [remote()]) => ({
  id,
  channel_id: "42",
  author: { id: "7" },
  content: "",
  timestamp: "now",
  attachments: files,
});
const receive = (files = [remote()], id = "100") =>
  handler.handler(
    envelope(ImportMessage.create(toPayload(message(id, files)))),
    context,
  );
const stored = () => readdir(attachments.dir).catch(() => []);

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "discord-attachments-"));
  attachments = new FileAttachmentStore(dir, {
    dir: "files",
    maxFiles: 2,
    maxFileSize: 8,
  });
  events = [];
  controller = new AbortController();
  context = {
    attachments,
    signal: controller.signal,
    sendCommand: vi.fn(),
    runs: { succeed: vi.fn(), fail: vi.fn() },
    kill: vi.fn(),
    getState: testGetState(events),
    log: () => {},
    emit: async (pending) => {
      const event = envelope(pending);
      events.push(event);
      return event;
    },
  };
  fetchMock = vi
    .fn<typeof fetch>()
    .mockImplementation(async () => new Response("hello"));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await rm(dir, { recursive: true, force: true });
});

test("stores ordered files, measured sizes and portable sanitized metadata", async () => {
  expect(
    await receive([
      remote("90", { size: 0 }),
      remote("91", { content_type: "TEXT/PLAIN" }),
    ]),
  ).toEqual({ received: true });
  const files = events.filter(MessageReceived.is)[0].payload.attachments!;
  expect(
    files.map(({ filename, mediaType, size }) => ({
      filename,
      mediaType,
      size,
    })),
  ).toEqual([
    { filename: "note.txt", mediaType: "application/octet-stream", size: 5 },
    { filename: "note.txt", mediaType: "text/plain", size: 5 },
  ]);
  for (const file of files) {
    expect(file.attachmentId).toMatch(/^[a-f0-9-]{14}7/);
    expect(await readFile(attachments.path(file.attachmentId), "utf8")).toBe(
      "hello",
    );
  }
  expect(JSON.stringify(events)).not.toMatch(/secret|https:|remoteAttachments/);
  expect(JSON.stringify(events)).not.toContain(dir);
  expect(
    fetchMock.mock.calls.every(
      ([, options]) => !options?.headers && options?.redirect === "manual",
    ),
  ).toBe(true);
});

test.each<readonly [string, readonly ReturnType<typeof remote>[]]>([
  ["too_many_files", [remote(), remote("91"), remote("92")]],
  ["file_too_large", [remote("90", { size: 9 })]],
  ...[
    "https://cdn.discordapp.com.evil.com/attachments/42/90/a",
    "https://cdn.discordapp.com/attachments/43/90/a",
    "https://cdn.discordapp.com/attachments/42/91/a",
    "https://cdn.discordapp.com:444/attachments/42/90/a",
    "https://token@cdn.discordapp.com/attachments/42/90/a",
    "http://cdn.discordapp.com/attachments/42/90/a",
    "https://cdn.discordapp.com/attachments/42/90/a%2f..%2fb",
    "https://cdn.discordapp.com/attachments/42/90/a%5cb",
    "https://cdn.discordapp.com/attachments/42/90/%zz",
    "not a URL",
  ].map((url) => ["invalid_url", [remote("90", { url })]] as const),
])("rejects %s before network work", async (reason, files) => {
  expect(await receive([...files])).toEqual({ received: false, failed: true });
  expect(events.filter(MessageImportFailed.is)[0].payload.reason).toBe(reason);
  expect(fetchMock).not.toHaveBeenCalled();
  expect(await stored()).toEqual([]);
});

test.each([undefined, "1", "9999"])(
  "enforces streamed bytes regardless of length %s and cleans earlier files",
  async (length) => {
    fetchMock.mockResolvedValueOnce(new Response("ok"));
    fetchMock.mockResolvedValueOnce(
      new Response("123456789", {
        headers: length ? { "content-length": length } : {},
      }),
    );
    expect(await receive([remote(), remote("91")])).toEqual({
      received: false,
      failed: true,
    });
    expect(events.filter(MessageImportFailed.is)[0].payload).toMatchObject({
      reason: "file_too_large",
      attachmentId: "91",
    });
    expect(await stored()).toEqual([]);
    expect(await receive([remote()], "101")).toEqual({ received: true });
  },
);

test("refreshes expired URLs once, matches by ID and keeps credentials off the CDN", async () => {
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 403 }));
  fetchMock.mockResolvedValueOnce(
    Response.json(
      message("100", [
        remote("91"),
        remote("90", { url: remote().url + "&fresh=true" }),
      ]),
    ),
  );
  fetchMock.mockResolvedValueOnce(new Response("fresh"));
  expect(await receive()).toEqual({ received: true });
  expect(fetchMock.mock.calls[1][0]).toBe(
    "https://discord.com/api/v10/channels/42/messages/100",
  );
  expect(fetchMock.mock.calls[1][1]?.headers).toMatchObject({
    Authorization: "Bot secret-token",
  });
  expect(fetchMock.mock.calls[2][0]).toContain("&fresh=true");
  expect(fetchMock.mock.calls[2][1]?.headers).toBeUndefined();
  expect(JSON.stringify(events)).not.toMatch(/secret|fresh=true/);
});

test.each([
  [
    "redirect",
    () =>
      new Response(null, {
        status: 302,
        headers: { location: "https://evil.com" },
      }),
  ],
  ["missing_file", () => new Response(null, { status: 404 })],
  [
    "download_failed",
    () => new Response(null, { status: 500, headers: { "retry-after": "0" } }),
  ],
])("records terminal %s and leaves no files", async (reason, response) => {
  fetchMock.mockImplementation(async () => response());
  expect(await receive()).toEqual({ received: false, failed: true });
  expect(events.filter(MessageImportFailed.is)[0].payload.reason).toBe(reason);
  expect(await stored()).toEqual([]);
});

test("a failed refresh records only a reason code and can be fetched again", async () => {
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 403 }));
  fetchMock.mockRejectedValueOnce(new Error("secret-token secret-signature"));
  expect(await receive()).toEqual({ received: false, failed: true });
  expect(events.filter(MessageImportFailed.is)[0].payload.reason).toBe(
    "refresh_failed",
  );
  expect(JSON.stringify(events)).not.toContain("secret");
  expect(await stored()).toEqual([]);
  expect(await receive()).toEqual({ received: true });
});

test.each([429, 503])(
  "honors Retry-After for %s then succeeds",
  async (status) => {
    fetchMock.mockResolvedValueOnce(
      new Response(null, { status, headers: { "retry-after": "0.02" } }),
    );
    const started = Date.now();
    expect(await receive()).toEqual({ received: true });
    expect(Date.now() - started).toBeGreaterThanOrEqual(18);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  },
);

test("retries a transient network error once", async () => {
  fetchMock.mockRejectedValueOnce(new TypeError("network"));
  expect(await receive()).toEqual({ received: true });
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test("cleans a body cancelled during shutdown without recording a failure", async () => {
  fetchMock.mockResolvedValueOnce(new Response("first"));
  fetchMock.mockResolvedValueOnce(
    new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode("part"));
        },
      }),
    ),
  );
  const pending = receive([remote(), remote("91")]);
  const outcome = expect(pending).rejects.toThrow();
  await vi.waitFor(async () => expect((await stored()).length).toBe(2));
  controller.abort();
  await outcome;
  expect(events).toEqual([]);
  expect(await stored()).toEqual([]);
});

test("request body timeouts and total Retry-After budget clean all files", async () => {
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) =>
    timeout(ms === 30_000 ? 20 : 50),
  );
  fetchMock.mockResolvedValueOnce(
    new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(new Uint8Array([1]));
        },
      }),
    ),
  );
  expect(await receive()).toEqual({ received: false, failed: true });
  expect(events.filter(MessageImportFailed.is).at(-1)!.payload.reason).toBe(
    "timeout",
  );
  expect(await stored()).toEqual([]);
  fetchMock.mockImplementation(
    async () =>
      new Response(null, { status: 429, headers: { "retry-after": "300" } }),
  );
  expect(await receive()).toEqual({ received: false, failed: true });
  expect(events.filter(MessageImportFailed.is).at(-1)!.payload.reason).toBe(
    "timeout",
  );
  expect(await stored()).toEqual([]);
});

test("append failure removes completed files; text works without a store", async () => {
  context.emit = vi.fn().mockRejectedValue(new Error("append failed"));
  await expect(receive()).rejects.toThrow("append failed");
  expect(await stored()).toEqual([]);
  context.attachments = undefined;
  await expect(receive()).rejects.toThrow("attachment store");
  context.emit = async (pending) => envelope(pending);
  expect(await receive([])).toEqual({ received: true });
});

test("send retains its text contract even if Discord returns attachments", async () => {
  fetchMock.mockResolvedValueOnce(Response.json(message()));
  await handlerFor(SendMessage).handler(
    envelope(SendMessage.create({ channelId: "42", content: "hello" })),
    context,
  );
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(events[0].payload).not.toHaveProperty("remoteAttachments");
  expect(events[0].payload).not.toHaveProperty("attachments");
});

test("concurrent imports store one batch and replayed duplicates do no I/O", async () => {
  const store = new MemoryStore();
  const log = new EventLog({
    store,
    registry: buildEventRegistry({ ...stelisEvents, ...plugin.events }),
    commands: buildCommandRegistry(plugin.commands),
  });
  const router = () =>
    new ReactionRouter({
      log,
      attachments,
      handlers: plugin.handlers,
      executor: { run: vi.fn(), kill: vi.fn() },
    });
  let running = router();
  await running.start();
  try {
    const commands = await log.append(
      [
        ImportMessage.create(toPayload(message())),
        ImportMessage.create(toPayload(message())),
      ],
      { origin: "test" },
    );
    const results = await Promise.all(
      commands.map((command) =>
        running.awaitCommand(command, controller.signal),
      ),
    );
    expect(results.map((r) => r.result)).toEqual([
      { received: true },
      { received: false },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await stored()).toHaveLength(1);
    await running.stop();
    running = router();
    await running.start();
    const [again] = await log.append(
      ImportMessage.create(toPayload(message())),
      {
        origin: "test",
      },
    );
    expect(
      (await running.awaitCommand(again!, controller.signal)).result,
    ).toEqual({
      received: false,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  } finally {
    await running.stop();
  }
});

test("a broken body retries from byte zero and removes its partial output", async () => {
  fetchMock.mockResolvedValueOnce(
    new Response(
      new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode("bad"));
        },
        pull(c) {
          c.error(new TypeError("secret-signature stream failed"));
        },
      }),
    ),
  );
  expect(await receive()).toEqual({ received: true });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  const file = events.filter(MessageReceived.is)[0].payload.attachments![0];
  expect(file.size).toBe(5);
  expect(await readFile(attachments.path(file.attachmentId), "utf8")).toBe(
    "hello",
  );
  expect(await stored()).toEqual([file.attachmentId]);
});

test("exhausted broken bodies leave no files or secrets in diagnostics", async () => {
  fetchMock.mockImplementation(
    async () =>
      new Response(
        new ReadableStream({
          start(c) {
            c.error(new TypeError("secret-token secret-signature"));
          },
        }),
      ),
  );
  expect(await receive()).toEqual({ received: false, failed: true });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(await stored()).toEqual([]);
  expect(JSON.stringify(events)).not.toContain("secret");
});

test("refresh runs only once across a batch and missing refreshed IDs are terminal", async () => {
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 403 }));
  fetchMock.mockResolvedValueOnce(
    Response.json(message("100", [remote("90")])),
  );
  fetchMock.mockResolvedValueOnce(new Response("ok"));
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 403 }));
  expect(await receive([remote(), remote("91")])).toEqual({
    received: false,
    failed: true,
  });
  expect(events.filter(MessageImportFailed.is)[0].payload).toMatchObject({
    reason: "missing_file",
    attachmentId: "91",
  });
  expect(
    fetchMock.mock.calls.filter(([url]) =>
      String(url).startsWith("https://discord.com/"),
    ),
  ).toHaveLength(1);
  expect(await stored()).toEqual([]);
});

test("history records failed imports beside received messages", async () => {
  fetchMock.mockResolvedValueOnce(
    Response.json([
      message("101"),
      message("100", [remote("90", { size: 99 })]),
    ]),
  );
  context.sendCommand = (async (pending: any) => ({
    status: "done" as const,
    result: await handler.handler(envelope(pending), context),
  })) as unknown as HandlerContext["sendCommand"];
  await handlerFor(FetchMessages).handler(
    envelope(FetchMessages.create({ channelId: "42" })),
    context,
  );
  expect(
    events.filter(MessageReceived.is).map((event) => event.payload.messageId),
  ).toEqual(["101"]);
  expect(
    events
      .filter(MessageImportFailed.is)
      .map((event) => event.payload.messageId),
  ).toEqual(["100"]);
  expect(await stored()).toHaveLength(1);
});
