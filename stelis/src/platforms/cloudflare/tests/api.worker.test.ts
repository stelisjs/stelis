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
import { stelisCommands } from "../../../core/system/commands/stelis-commands.js";
import {
  CommandHandled,
  stelisEvents,
} from "../../../core/system/events/stelis-events.js";
import {
  LIVE_STREAM_PROTOCOL,
  tokenProtocol,
} from "../../../shared/live-stream.js";
import {
  Build,
  Built,
  RequestSample,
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
