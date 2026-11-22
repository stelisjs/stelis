import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import { z } from "zod";
import { central } from "../../../core/config/definitions/api.js";
import type { StelisConfig } from "../../../core/config/services/config.js";
import {
  buildCommandRegistry,
  command,
  query,
} from "../../../core/eventsourcing/definitions/command.js";
import {
  buildEventRegistry,
  event,
  type Envelope,
} from "../../../core/eventsourcing/definitions/event.js";
import { projection } from "../../../core/eventsourcing/definitions/projection.js";
import { EventLog } from "../../../core/eventsourcing/services/event-log.js";
import {
  defineHandler,
  defineProcessManager,
  defineRunHandler,
} from "../../../core/runs/definitions/reaction.js";
import {
  ReadUserRole,
  stelisCommands,
} from "../../../core/system/commands/stelis-commands.js";
import {
  CommandHandled,
  stelisEvents,
} from "../../../core/system/events/stelis-events.js";
import { serveGroup } from "../../../main/function-group.js";
import { signatureHeaders } from "../../../shared/request-signature.js";
import {
  startCentralServer,
  type CentralServer,
} from "../../../testing/central-server.js";
import { runGroup, type Worker } from "../index.js";

const RequestSample = command("RequestSample", z.object({ tile: z.string() }), {
  result: z.object({ requested: z.number() }),
});
const OrderTile = command(
  "OrderTile",
  z.object({ tile: z.string(), fail: z.boolean().optional() }),
);
const Restock = command("Restock", z.object({ tile: z.string() }));
const Render = command("Render", z.object({ tile: z.string() }));
const ReadStudio = query("ReadStudio", z.object({ studio: z.string() }), {
  result: z.object({ requested: z.number() }),
});
const SampleRequested = event(
  "SampleRequested",
  z.object({ tile: z.string() }),
);
const TileOrdered = event("TileOrdered", z.object({ tile: z.string() }));
const Restocked = event("Restocked", z.object({ tile: z.string() }));

const samples = projection([SampleRequested], {
  initial: () => ({ count: 0 }),
  reduce: ({ count }) => ({ count: count + 1 }),
});

let server: CentralServer;
let log: EventLog;

beforeEach(async () => {
  server = await startCentralServer({ app: "tiles", token: "secret" });
  log = new EventLog({
    store: server.store,
    registry: buildEventRegistry({
      ...stelisEvents,
      SampleRequested,
      TileOrdered,
      Restocked,
    }),
    commands: buildCommandRegistry({
      ...stelisCommands,
      RequestSample,
      OrderTile,
      Restock,
      Render,
    }),
  });
});

afterEach(async () => {
  await server.close();
});

function config(): StelisConfig {
  return {
    api: central({ url: server.url, app: "tiles" }),
    events: { SampleRequested, TileOrdered, Restocked },
    commands: { RequestSample, OrderTile, Restock, Render, ReadStudio },
    roles: { customer: [ReadStudio, RequestSample] },
    groups: {
      functions: {
        handlers: [
          defineHandler({
            trigger: RequestSample,
            handler: async (sent, { emit, getState, log: say }) => {
              say("requesting", sent.payload.tile);
              await emit(SampleRequested.create({ tile: sent.payload.tile }));
              return { requested: (await getState(samples)).count };
            },
          }),
          defineHandler({
            trigger: OrderTile,
            handler: async (sent, { emit, sendCommand }) => {
              if (sent.payload.fail === true) {
                throw new Error("No such tile.");
              }
              const restocked = await sendCommand(
                Restock.create({ tile: sent.payload.tile }),
              );
              if (restocked.status !== "done") {
                throw new Error(`Restock ${restocked.status}.`);
              }
              await emit(TileOrdered.create({ tile: sent.payload.tile }));
              throw new Error("Ordered, then broke.");
            },
          }),
          defineHandler({
            trigger: ReadStudio,
            handler: async (_asked, { getState }) => ({
              requested: (await getState(samples)).count,
            }),
          }),
          defineHandler({
            trigger: ReadUserRole,
            handler: async ({ payload }) =>
              payload.headers["x-role"] ? { role: "customer" } : {},
          }),
        ],
        processManagers: {
          restockSampled: defineProcessManager({
            trigger: SampleRequested,
            where: (sampled) => sampled.payload.tile !== "plain",
            handler: async (sampled, { sendCommand }) => {
              await sendCommand(
                Restock.create({ tile: sampled.payload.tile }),
                { await: false },
              );
            },
          }),
        },
      },
      laptop: {
        handlers: [
          defineHandler({
            trigger: Restock,
            handler: async (sent, { emit }) => {
              await emit(Restocked.create({ tile: sent.payload.tile }));
            },
          }),
          defineRunHandler({
            trigger: Render,
            handler: async () => {},
          }),
        ],
        processManagers: {
          renderOrdered: defineProcessManager({
            trigger: TileOrdered,
            handler: async () => {},
          }),
        },
      },
    },
  };
}

async function signed(
  path: string,
  body: unknown,
  options: { token?: string; now?: number } = {},
): Promise<Request> {
  const text = JSON.stringify(body);
  return new Request(`https://tiles-functions.example.workers.dev${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(await signatureHeaders(options.token ?? "secret", text, options.now)),
    },
    body: text,
  });
}

async function call(
  worker: Worker,
  path: string,
  body: unknown,
  options?: { token?: string; now?: number },
): Promise<{ status: number; body: any }> {
  const response = await worker.fetch(await signed(path, body, options), {
    STELIS_APP_TOKEN: "secret",
  });
  return { status: response.status, body: await response.json() };
}

async function send(
  pending: Parameters<EventLog["append"]>[0],
): Promise<Envelope> {
  const [sent] = await log.append(pending, { origin: "api" });
  return sent!;
}

async function entries(): Promise<Envelope[]> {
  const read: Envelope[] = [];
  for await (const entry of log.read({ kinds: ["event", "command"] })) {
    read.push(entry);
  }
  return read;
}

test("a command runs its handler, which reads state and appends through central with the command's lineage", async () => {
  const worker = runGroup(config(), "functions");
  const sent = await send(RequestSample.create({ tile: "terrazzo" }));

  const answer = await call(worker, "/command", { command: sent });

  expect(answer).toEqual({
    status: 200,
    body: { status: "done", result: { requested: 1 } },
  });
  const [, sampled] = await entries();
  expect(sampled).toMatchObject({
    type: "SampleRequested",
    payload: { tile: "terrazzo" },
    origin: "handler:RequestSample",
    causationId: sent.id,
    correlationId: sent.correlationId,
  });
  expect(server.runLogs.get(sent.id)?.slice(1)).toEqual([
    "requesting terrazzo\n",
  ]);
});

test("a handler that throws before it appends is rejected, and after it appends is failed", async () => {
  const worker = runGroup(config(), "functions");
  const refused = await send(
    OrderTile.create({ tile: "terrazzo", fail: true }),
  );

  expect((await call(worker, "/command", { command: refused })).body).toEqual({
    status: "rejected",
    reason: "No such tile.",
  });

  const ordered = await send(OrderTile.create({ tile: "terrazzo" }));
  const answering = call(worker, "/command", { command: ordered });
  let restock: Envelope | undefined;
  while (restock === undefined) {
    restock = (await entries()).find((entry) => Restock.is(entry));
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  await log.append(
    CommandHandled.create({ commandId: restock.id, command: Restock.name }),
    {
      origin: "handler:Restock",
      causationId: restock.id,
      correlationId: restock.correlationId,
    },
  );

  expect((await answering).body).toEqual({
    status: "failed",
    reason: "Ordered, then broke.",
  });
  expect(restock).toMatchObject({
    origin: "handler:OrderTile",
    causationId: ordered.id,
  });
  expect((await entries()).map((entry) => entry.type)).toContain("TileOrdered");
});

test("a command it awaits that has not ended by the time limit fails the handler", async () => {
  const serve = serveGroup(config(), "functions", {
    timeLimitMs: 300,
    pollMs: 20,
  })("secret");
  const ordered = await send(OrderTile.create({ tile: "terrazzo" }));

  const answer = await call({ fetch: serve }, "/command", { command: ordered });

  expect(answer.body).toEqual({
    status: "failed",
    reason: expect.stringMatching(
      /^"Restock" \(.+\) had not ended when the request's time limit came\.$/,
    ),
  });
});

test("a process manager's where runs in the Worker; a declined trigger appends nothing", async () => {
  const worker = runGroup(config(), "functions");
  const [plain] = await log.append(SampleRequested.create({ tile: "plain" }), {
    origin: "test",
  });
  const before = (await entries()).length;

  const declined = await call(worker, "/process-manager", {
    name: "restockSampled",
    trigger: plain,
  });

  expect(declined.body).toEqual({ status: "declined" });
  expect(await entries()).toHaveLength(before);

  const [sampled] = await log.append(
    SampleRequested.create({ tile: "terrazzo" }),
    {
      origin: "test",
    },
  );
  const ran = await call(worker, "/process-manager", {
    name: "restockSampled",
    trigger: sampled,
  });

  expect(ran.body).toEqual({
    status: "succeeded",
    processManagerId: expect.any(String),
  });
  expect((await entries()).at(-1)).toMatchObject({
    kind: "command",
    type: "Restock",
    origin: "process-manager:restockSampled",
    processManagerId: ran.body.processManagerId,
    causationId: sampled!.id,
  });
});

test("queries are answered on /query, ReadUserRole among them", async () => {
  const worker = runGroup(config(), "functions");
  await log.append(SampleRequested.create({ tile: "terrazzo" }), {
    origin: "test",
  });

  expect(
    await call(worker, "/query", {
      type: "ReadStudio",
      payload: { studio: "zagreb" },
    }),
  ).toEqual({
    status: 200,
    body: { requested: 1 },
  });
  expect(
    (
      await call(worker, "/query", {
        type: ReadUserRole.name,
        payload: {
          url: "https://tiles.example.com/",
          headers: { "x-role": "yes" },
        },
      })
    ).body,
  ).toEqual({ role: "customer" });
  expect(
    (await call(worker, "/query", { type: "ReadStudio", payload: {} })).status,
  ).toBe(400);
});

test("a handler or process manager outside the group answers 404, and an event a process manager does not list answers 400", async () => {
  const worker = runGroup(config(), "functions");
  const restock = await send(Restock.create({ tile: "terrazzo" }));
  const [ordered] = await log.append(TileOrdered.create({ tile: "terrazzo" }), {
    origin: "test",
  });

  expect((await call(worker, "/command", { command: restock })).status).toBe(
    404,
  );
  expect(
    (
      await call(worker, "/process-manager", {
        name: "renderOrdered",
        trigger: ordered,
      })
    ).status,
  ).toBe(404);
  expect(
    (await call(worker, "/query", { type: "stelis.ReadRuns", payload: {} }))
      .status,
  ).toBe(404);
  expect(
    await call(worker, "/process-manager", {
      name: "restockSampled",
      trigger: ordered,
    }),
  ).toEqual({
    status: 400,
    body: {
      error: '"TileOrdered" does not trigger process manager "restockSampled".',
    },
  });
  expect((await entries()).map((entry) => entry.type)).toEqual([
    "Restock",
    "TileOrdered",
  ]);
});

test("a request with a bad signature or an old timestamp is refused", async () => {
  const worker = runGroup(config(), "functions");
  const sent = await send(RequestSample.create({ tile: "terrazzo" }));

  const forged = await call(
    worker,
    "/command",
    { command: sent },
    { token: "guess" },
  );
  const stale = await call(
    worker,
    "/command",
    { command: sent },
    { now: Date.now() - 6 * 60_000 },
  );
  const unsigned = await worker.fetch(
    new Request("https://tiles-functions.example.workers.dev/command", {
      method: "POST",
      body: JSON.stringify({ command: sent }),
    }),
    { STELIS_APP_TOKEN: "secret" },
  );

  expect(forged).toEqual({
    status: 401,
    body: {
      error:
        "The request's signature does not match its body and the app token.",
    },
  });
  expect(stale).toEqual({
    status: 401,
    body: {
      error: "The request's timestamp is more than five minutes from now.",
    },
  });
  expect(unsigned.status).toBe(401);
  expect((await entries()).map((entry) => entry.type)).toEqual([
    "RequestSample",
  ]);
});

test("a Worker without the STELIS_APP_TOKEN secret answers 500", async () => {
  const worker = runGroup(config(), "functions");

  const response = await worker.fetch(await signed("/command", {}), {});

  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({
    error:
      "The Worker secret STELIS_APP_TOKEN is not set. Set it with `wrangler secret put STELIS_APP_TOKEN`.",
  });
});

test("runGroup refuses a group the config does not name, a config without a central API, and a group stelis deploy refuses", () => {
  expect(() => runGroup(config(), "cloud")).toThrow(
    'Group "cloud" is not in `groups`. The groups are: functions, laptop.',
  );
  expect(() =>
    runGroup(
      { ...config(), api: { kind: "local", db: "postgres://localhost/tiles" } },
      "functions",
    ),
  ).toThrow("the config needs `api: central(...)`");

  const settle = defineProcessManager({
    trigger: SampleRequested,
    debounce: 100,
    handler: async () => {},
  });
  const base = config();
  const functions = {
    ...base.groups?.["functions"],
    processManagers: { settle },
  };
  expect(() =>
    runGroup({ ...base, groups: { ...base.groups, functions } }, "functions"),
  ).toThrow('Process manager "settle" in group "functions" sets `debounce`');
});
