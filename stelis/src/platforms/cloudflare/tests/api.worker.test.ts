import {
  evictDurableObject,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { ApiClient } from "../../../adapters/api-client/client.js";
import { ApiEventStore } from "../../../adapters/api-client/event-store.js";
import { buildCommandRegistry } from "../../../core/eventsourcing/definitions/command.js";
import {
  buildEventRegistry,
  type Envelope,
} from "../../../core/eventsourcing/definitions/event.js";
import { EventLog } from "../../../core/eventsourcing/services/event-log.js";
import { logClaims } from "../../../core/runs/services/command-claims.js";
import {
  ChannelOpened,
  CommandHandled,
  MachineStarted,
  stelisEvents,
} from "../../../core/system/events/stelis-events.js";
import {
  SendChannelMessage,
  stelisCommands,
} from "../../../core/system/commands/stelis-commands.js";
import { ApiAttachments } from "../../../adapters/api-client/attachments.js";
import type { Attachment } from "../../../core/bots/definitions/attachment.js";
import {
  machineStream,
  TERMINALS_CHANNEL,
} from "../../../core/runs/services/machines.js";
import {
  TERMINAL_IN,
  TERMINAL_OUT,
} from "../../../core/runs/services/remote-terminals.js";
import {
  LIVE_STREAM_PROTOCOL,
  tokenProtocol,
} from "../../../shared/live-stream.js";
import {
  Build,
  Built,
  RequestSample,
  SAMPLES_UI,
  SampleRequested,
} from "../../../../test/fixtures/cloudflare-api/config.ts";

const ORIGIN = "https://tiles.example.workers.dev";
const TOKEN = "secret";
const BEARER = { authorization: `Bearer ${TOKEN}` };
const STREAM = "/api/stream?kinds=event&kinds=command";

interface Message {
  type: string;
  [field: string]: any;
}

interface Socket {
  protocol: string | null;
  find(match: (message: Message) => boolean): Promise<Message>;
  send(message: unknown): void;
  close(): void;
}

const opened: Socket[] = [];

afterEach(() => {
  for (const socket of opened.splice(0)) {
    socket.close();
  }
  vi.unstubAllGlobals();
});

function call(path: string, init?: RequestInit): Promise<Response> {
  return exports.default.fetch(`${ORIGIN}${path}`, init);
}

function send(
  type: string,
  payload: unknown,
  headers: Record<string, string>,
): Promise<Response> {
  return call("/api/commands?await=1", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ type, payload }),
  });
}

async function connect(
  path: string,
  headers: Record<string, string>,
): Promise<Socket> {
  const response = await call(path, {
    headers: { upgrade: "websocket", ...headers },
  });
  expect(response.status).toBe(101);
  const ws = response.webSocket!;
  ws.accept();
  const messages: Message[] = [];
  ws.addEventListener("message", (event) => {
    const text = String(event.data);
    messages.push(
      text.startsWith("{") ? (JSON.parse(text) as Message) : { type: text },
    );
  });
  const socket: Socket = {
    protocol: response.headers.get("sec-websocket-protocol"),
    find: (match) => eventually(() => messages.find(match)),
    send: (message) => ws.send(JSON.stringify(message)),
    close: () => ws.close(1000),
  };
  opened.push(socket);
  return socket;
}

async function eventually<T>(
  read: () => T | undefined | Promise<T | undefined>,
): Promise<T> {
  for (let attempt = 0; attempt < 500; attempt++) {
    const value = await read();
    if (value !== undefined) {
      return value;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("Timed out waiting.");
}

function isEvent(type: string): (message: Message) => boolean {
  return (message) => message.type === "event" && message.event.type === type;
}

function machineLog(): EventLog {
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
    exports.default.fetch(new Request(input, init)),
  );
  return new EventLog({
    store: new ApiEventStore(
      new ApiClient({ url: `${ORIGIN}/api`, token: TOKEN }),
    ),
    registry: buildEventRegistry({ ...stelisEvents, SampleRequested, Built }),
    commands: buildCommandRegistry({ ...stelisCommands, RequestSample, Build }),
  });
}

async function readAll(log: EventLog, type: string): Promise<Envelope[]> {
  const entries: Envelope[] = [];
  for await (const entry of log.read({
    kinds: ["event", "command"],
    types: [type],
  })) {
    entries.push(entry);
  }
  return entries;
}

test("a command of a Worker group is handled, and its events reach a connected page", async () => {
  const page = await connect(STREAM, {
    "sec-websocket-protocol": LIVE_STREAM_PROTOCOL,
    "x-role": "customer",
  });
  expect(page.protocol).toBe(LIVE_STREAM_PROTOCOL);
  await page.find((message) => message.type === "caught-up");

  const response = await send(
    "RequestSample",
    { tile: "terrazzo" },
    { "x-role": "customer" },
  );

  expect(response.status).toBe(200);
  const outcome = (await response.json()) as {
    status: string;
    caused: Envelope[];
  };
  expect(outcome.status).toBe("done");
  expect(outcome.caused.map((entry) => entry.type)).toContain(
    "SampleRequested",
  );
  await page.find(isEvent("RequestSample"));
  await page.find(isEvent("SampleRequested"));
});

test("a command of another group waits until a machine connected to the Worker claims and ends it", async () => {
  const machine = await connect("/api/machine", BEARER);
  machine.send({
    type: "hello",
    machineId: "m1",
    machine: "laptop",
    groups: ["myMac"],
  });
  const welcome = await machine.find((message) => message.type === "welcome");
  expect(welcome["machines"]).toEqual([
    {
      machineId: "the Cloudflare Worker",
      machine: "the Cloudflare Worker",
      groups: ["server"],
    },
  ]);

  const answering = send("Build", { tile: "terrazzo" }, BEARER).then(
    async (response) => (await response.json()) as { status: string },
  );
  await machine.find((message) => message.type === "appended");
  const waited = await Promise.race([
    answering,
    new Promise((resolve) => setTimeout(() => resolve("waiting"), 200)),
  ]);
  expect(waited).toBe("waiting");

  const log = machineLog();
  const build = await eventually(async () =>
    (await readAll(log, Build.name)).at(-1),
  );
  expect(
    await logClaims(log, { machineId: "m1", machine: "laptop" }).claim(build),
  ).toBe(true);
  const lineage = {
    origin: "handler:Build",
    causationId: build.id,
    correlationId: build.correlationId,
  };
  await log.append(Built.create({ tile: "terrazzo" }), lineage);
  await log.append(
    CommandHandled.create({ commandId: build.id, command: Build.name }),
    lineage,
  );

  expect(await answering).toMatchObject({ status: "done" });
});

test("a cron fires on the alarm after the object has slept, and reaches a page that stayed connected", async () => {
  const stub = env.LOG.get(env.LOG.idFromName("log"));
  expect(await (await call("/api/health")).json()).toEqual({ ok: true });
  const page = await connect(STREAM, {
    "sec-websocket-protocol": `${LIVE_STREAM_PROTOCOL}, ${tokenProtocol(TOKEN)}`,
  });
  await page.find((message) => message.type === "caught-up");

  await evictDurableObject(stub);
  const due = Date.now() - 1_000;
  await runInDurableObject(stub, (_object, state) => {
    state.storage.sql.exec(
      "update timers set at = ? where key like 'cron:%'",
      due,
    );
  });
  await evictDurableObject(stub);
  expect(await runDurableObjectAlarm(stub)).toBe(true);

  const triggered = await eventually(async () => {
    const response = await call("/api/events?types=stelis.CronTriggered", {
      headers: BEARER,
    });
    const { events } = (await response.json()) as { events: Envelope[] };
    return events.length > 0 ? events : undefined;
  });
  expect(
    triggered.map(
      (event) => (event.payload as { scheduledAt: string }).scheduledAt,
    ),
  ).toEqual([new Date(due).toISOString()]);
  await page.find(isEvent("stelis.CronTriggered"));
});

test("a page follows a machine's terminal through the Worker across a sleep, and its keystrokes reach the machine", async () => {
  const stub = env.LOG.get(env.LOG.idFromName("log"));
  const machine = await connect("/api/machine", BEARER);
  machine.send({
    type: "hello",
    machineId: "m-terminal",
    machine: "studio",
    groups: ["myMac"],
  });
  await machine.find((message) => message.type === "welcome");
  machine.send({ type: "subscribe", channel: TERMINAL_IN });
  await machineLog().append(
    MachineStarted.create({
      machineId: "m-terminal",
      machine: "studio",
      groups: ["myMac"],
    }),
    {
      origin: "stelis",
      streamId: machineStream("m-terminal"),
      expectedVersion: 0,
    },
  );
  machine.send({
    type: "publish",
    channel: TERMINALS_CHANNEL,
    message: {
      machineId: "m-terminal",
      terminals: [{ runId: "run-t", runType: "step", status: "running" }],
    },
  });
  const tokenOffer = {
    "sec-websocket-protocol": `${LIVE_STREAM_PROTOCOL}, ${tokenProtocol(TOKEN)}`,
  };
  const page = await connect(STREAM, tokenOffer);
  page.send({ type: "terminals", watch: true });
  await page.find(
    (message) =>
      message.type === "terminals" &&
      message["terminals"].some(
        (terminal: { runId: string }) => terminal.runId === "run-t",
      ),
  );

  const terminal = await connect("/api/runs/run-t/terminal", tokenOffer);
  expect(terminal.protocol).toBe(LIVE_STREAM_PROTOCOL);
  const attach = await machine.find(
    (message) => message.type === "signal" && "attach" in message["message"],
  );
  const attachId = attach["message"].attach as string;
  const out = (message: unknown) =>
    machine.send({ type: "publish", channel: TERMINAL_OUT, message });
  out({ runId: "run-t", to: attachId, chunk: "earlier " });
  out({ runId: "run-t", to: attachId, replayed: true });
  out({ runId: "run-t", chunk: "now" });
  await terminal.find((message) => message.type === "now");
  terminal.send({ type: "input", data: "\r" });
  await machine.find(
    (message) => message.type === "signal" && message["message"].input === "\r",
  );

  await evictDurableObject(stub);
  out({ runId: "run-t", chunk: "after sleep" });
  await terminal.find((message) => message.type === "after sleep");
  const later = await connect(STREAM, tokenOffer);
  later.send({ type: "terminals", watch: true });
  await later.find(
    (message) =>
      message.type === "terminals" &&
      message["terminals"].some(
        (terminal: { runId: string }) => terminal.runId === "run-t",
      ),
  );
  const pressed = await eventually(async () => {
    const response = await call("/api/events?types=stelis.TerminalKeyPressed", {
      headers: BEARER,
    });
    const { events } = (await response.json()) as { events: Envelope[] };
    return events.length > 0 ? events : undefined;
  });
  expect(pressed[0]!.payload).toEqual({ runId: "run-t", key: "enter" });
});

test("a terminal socket for a run no machine announced is refused", async () => {
  const response = await call("/api/runs/nobody/terminal", {
    headers: {
      upgrade: "websocket",
      "sec-websocket-protocol": `${LIVE_STREAM_PROTOCOL}, ${tokenProtocol(TOKEN)}`,
    },
  });
  await response.text();
  expect(response.status).toBe(404);
});

test("a page that asks for a snapshot starts from the kept state of the UI's projections, before and after a sleep", async () => {
  const stub = env.LOG.get(env.LOG.idFromName("log"));
  const sent = await send("RequestSample", { tile: "slate" }, BEARER);
  expect(await sent.json()).toMatchObject({ status: "done" });
  const snapshotOf = async (headers: Record<string, string>) => {
    const page = await connect(
      `/api/stream?kinds=event&snapshot=${encodeURIComponent(SAMPLES_UI)}`,
      headers,
    );
    const first = await page.find(() => true);
    page.close();
    return first;
  };
  const tokenOffer = {
    "sec-websocket-protocol": `${LIVE_STREAM_PROTOCOL}, ${tokenProtocol(TOKEN)}`,
  };

  const before = await snapshotOf(tokenOffer);
  expect(before.type).toBe("snapshot");
  expect(before["states"].samples).toContain("slate");
  expect(before["position"]).toBeGreaterThan(0);

  await evictDurableObject(stub);
  const after = await snapshotOf(tokenOffer);
  expect(after).toEqual(before);
  const customer = await snapshotOf({
    "sec-websocket-protocol": LIVE_STREAM_PROTOCOL,
    "x-role": "customer",
  });
  expect(customer["states"]).toEqual(before["states"]);
  const kept = await runInDurableObject(stub, (_object, state) =>
    state.storage.sql
      .exec("select key from projection_states")
      .toArray()
      .map((row) => String(row["key"])),
  );
  expect(kept.some((key) => key.includes(":role:customer:"))).toBe(true);
});

test("a run's output that outgrows the database's tail moves to the bucket and reads back whole", async () => {
  const big = "x".repeat(300 * 1024);
  const appended = await call("/api/run-logs/run-big", {
    method: "POST",
    headers: { ...BEARER, "content-type": "application/json" },
    body: JSON.stringify({ chunks: [big, "end"] }),
  });
  expect(appended.status).toBe(200);
  await appended.text();

  const read = await call("/api/run-logs/run-big", { headers: BEARER });
  const { chunks } = (await read.json()) as { chunks: string[] };

  expect(chunks).toEqual([big, "end"]);
  const listed = await env.FILES.list({ prefix: "run-logs/run-big/" });
  expect(listed.objects).toHaveLength(1);
});

test("a message with files keeps them in the bucket and becomes a SendChannelMessage that a machine reads them back for", async () => {
  await machineLog().append(
    ChannelOpened.create({
      channelId: "chat-files",
      name: "Reader",
      bots: [{ bot: "reader", notify: "all" }],
    }),
    { origin: "test", correlationId: "chat-files" },
  );
  const form = new FormData();
  form.append("content", "see attached");
  form.append(
    "files",
    new Blob(["tile spec"], { type: "text/plain" }),
    "spec ✓.txt",
  );

  const response = await call(
    "/api/channels/chat-files/messages?timeoutMs=50",
    {
      method: "POST",
      headers: BEARER,
      body: form,
    },
  );

  expect(response.status).toBe(202);
  expect(await response.json()).toMatchObject({ status: "pending" });
  const [sent] = await readAll(machineLog(), SendChannelMessage.name);
  expect(sent!.payload).toMatchObject({
    channelId: "chat-files",
    content: "see attached",
  });
  const [file] = (sent!.payload as { attachments: Attachment[] }).attachments;
  expect(file).toMatchObject({
    filename: "spec ✓.txt",
    mediaType: "text/plain",
    size: 9,
  });
  const machine = new ApiAttachments(
    new ApiClient({ url: `${ORIGIN}/api`, token: TOKEN }),
  );
  expect(new TextDecoder().decode(await machine.read(file!.attachmentId))).toBe(
    "tile spec",
  );
  const download = await call(
    `/api/channels/chat-files/attachments/${file!.attachmentId}`,
    { headers: BEARER },
  );
  expect(download.headers.get("content-disposition")).toContain(
    "filename*=UTF-8''spec%20%E2%9C%93.txt",
  );
  expect(await download.text()).toBe("tile spec");

  const [uploaded] = await machine.upload([
    {
      bytes: new TextEncoder().encode("reply"),
      filename: "reply.txt",
      mediaType: "text/plain",
    },
  ]);
  expect(
    new TextDecoder().decode(await machine.read(uploaded!.attachmentId)),
  ).toBe("reply");
});

test("a message for a channel the log does not know is refused before any file is kept", async () => {
  const form = new FormData();
  form.append("files", new Blob(["x"]), "x.txt");
  const response = await call("/api/channels/nowhere/messages", {
    method: "POST",
    headers: BEARER,
    body: form,
  });
  expect(response.status).toBe(404);
  await response.text();
  const listed = await env.FILES.list({ prefix: "attachments/" });
  expect(listed.objects.every((object) => !object.key.endsWith("x.txt"))).toBe(
    true,
  );
});

test("migrate rewrites the object's log through the upcasters in its bundle and keeps the old table", async () => {
  const stub = env.LOG.get(env.LOG.idFromName("log"));
  const appended = await call("/api/store/append", {
    method: "POST",
    headers: { ...BEARER, "content-type": "application/json" },
    body: JSON.stringify({
      events: [
        {
          type: "TileGlazed",
          payload: { tile: "terrazzo" },
          metadata: {
            id: "0193a1b2-0000-7000-8000-000000000001",
            origin: "test",
            correlationId: "0193a1b2-0000-7000-8000-000000000001",
            timestamp: new Date().toISOString(),
          },
          schemaVersion: 1,
        },
      ],
    }),
  });
  expect(appended.status).toBe(200);
  await appended.text();
  const migrate = async (body: unknown) => {
    const response = await call("/api/store/migrate", {
      method: "POST",
      headers: { ...BEARER, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: response.status, report: await response.json() };
  };

  expect(await migrate({ dryRun: true })).toEqual({
    status: 200,
    report: expect.objectContaining({
      steps: [{ type: "TileGlazed", from: 1, to: 2, count: 1 }],
      copied: 0,
    }),
  });
  const { report } = await migrate({});

  expect(report).toMatchObject({
    archive: expect.stringMatching(/^events_\d{8}_\d{4}$/),
  });
  const rows = await runInDurableObject(stub, (_object, state) =>
    state.storage.sql
      .exec(
        "select payload, schema_version from events where type = 'TileGlazed'",
      )
      .toArray(),
  );
  expect(rows).toEqual([
    {
      payload: JSON.stringify({ tile: "terrazzo", finish: "matte" }),
      schema_version: 2,
    },
  ]);
  const refused = await call("/api/store/migrate", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  expect(refused.status).toBe(401);
  await refused.text();
});

test("the object refuses a copied row whose position holds another entry", async () => {
  const health = await call("/api/health");
  await health.text();
  const sent = await send("RequestSample", { tile: "onyx" }, BEARER);
  await sent.text();

  const response = await call("/api/store/import", {
    method: "POST",
    headers: { ...BEARER, "content-type": "application/json" },
    body: JSON.stringify({
      rows: [
        {
          globalPosition: 1,
          streamId: "$all",
          version: null,
          kind: "event",
          type: "SampleRequested",
          payload: { tile: "copied" },
          metadata: {},
          createdAt: new Date().toISOString(),
        },
      ],
    }),
  });

  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({
    error: { code: "import_refused" },
  });
});
