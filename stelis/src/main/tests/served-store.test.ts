import { once } from "node:events";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { WebSocket } from "ws";
import { z } from "zod";
import { ApiClient } from "../../adapters/api-client/client.js";
import { ApiEventStore } from "../../adapters/api-client/event-store.js";
import { MachineSocket } from "../../adapters/api-client/machine-socket.js";
import { tokenCheck } from "../../adapters/http/web/access.js";
import {
  createStelisServer,
  type StelisServer,
} from "../../adapters/http/express/app.js";
import { storeRoutes } from "../../adapters/http/express/store-routes.js";
import {
  buildEventRegistry,
  event,
  type Envelope,
} from "../../core/eventsourcing/definitions/event.js";
import { EventLog } from "../../core/eventsourcing/services/event-log.js";
import { MemorySignals } from "../../core/runs/services/memory-signals.js";
import { Machines } from "../../core/runs/services/machines.js";
import type { RunState } from "../../core/runs/projections/run-fold.js";
import type { RunService } from "../../core/runs/services/run-service.js";
import {
  MachineStarted,
  MachineStopped,
  stelisEvents,
} from "../../core/system/events/stelis-events.js";
import { MemoryStore } from "../../testing/memory-store.js";
import { servedStore } from "../served-store.js";

const Noted = event("Noted", z.object({ n: z.number() }));
const registry = buildEventRegistry({ Noted, ...stelisEvents });
const TOKEN = "machine-secret";
const LOST_AFTER_MS = 100;
const laptop = { machineId: "m1", machine: "laptop", groups: [] };

let server: StelisServer;
let url: string;
let api: EventLog;
let runs: RunState[];
let failed: string[];
let machines: Machines;
const stops: (() => void | Promise<void>)[] = [];

beforeEach(async () => {
  const store = new MemoryStore();
  api = new EventLog({ store, registry });
  runs = [];
  failed = [];
  const signals = new MemorySignals();
  machines = new Machines({
    log: api,
    signals,
    commands: () => [],
    runs: {
      all: () => runs,
      fail: async (runId) => {
        failed.push(runId);
      },
    },
    lostAfterMs: LOST_AFTER_MS,
  });
  await machines.start();
  machines.watch();
  server = createStelisServer({
    log: api,
    runService: {} as RunService,
    store: storeRoutes({
      store: servedStore(api, store),
      runLogs: { append: async () => {}, read: async () => [] },
      signals,
      checkToken: tokenCheck(TOKEN),
      presence: machines,
    }),
  });
  url = `http://127.0.0.1:${await server.listen()}/api`;
  stops.push(() => machines.stop());
});

afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) {
    await stop();
  }
  await server.close();
});

function machineLog(): EventLog {
  const socket = new MachineSocket({ url, token: TOKEN }, laptop);
  stops.push(() => socket.close());
  return new EventLog({
    store: new ApiEventStore(new ApiClient({ url, token: TOKEN }), { socket }),
    registry,
  });
}

async function connect(): Promise<WebSocket> {
  const ws = new WebSocket(`${url.replace(/^http/, "ws")}/machine`, {
    headers: { authorization: `Bearer ${TOKEN}` },
  });
  stops.push(() => ws.terminate());
  await once(ws, "open");
  ws.send(JSON.stringify({ type: "hello", ...laptop }));
  await once(ws, "message");
  return ws;
}

async function announced(): Promise<void> {
  await api.append(MachineStarted.create(laptop), {
    origin: "laptop",
    streamId: "stelis.machine-m1",
    expectedVersion: 0,
  });
  runs = [{ runId: "run-1", machineId: "m1", status: "running" } as RunState];
}

async function stopped(): Promise<unknown[]> {
  const reasons: unknown[] = [];
  for await (const row of api.read({ types: [MachineStopped.name] })) {
    reasons.push((row.payload as { reason: string }).reason);
  }
  return reasons;
}

test("an append a machine sends over HTTP reaches the API process's subscribers", async () => {
  const seen: Envelope[] = [];
  api.subscribe((envelope) => {
    seen.push(envelope);
  });

  const [sent] = await machineLog().append(Noted.create({ n: 1 }), {
    origin: "laptop",
  });

  expect(seen).toEqual([
    expect.objectContaining({
      id: sent!.id,
      type: "Noted",
      payload: { n: 1 },
      origin: "laptop",
      position: sent!.position,
    }),
  ]);
});

test("a machine following the API process hears what the API process appends", async () => {
  const machine = machineLog();
  const seen: unknown[] = [];
  machine.subscribe((envelope) => {
    seen.push(envelope.payload);
  });
  stops.push(await machine.follow());

  await api.append(Noted.create({ n: 1 }), { origin: "api" });
  await api.append(Noted.create({ n: 2 }), { origin: "api" });

  await vi.waitFor(() => expect(seen).toEqual([{ n: 1 }, { n: 2 }]));
});

test("the store routes need the token in a project without roles", async () => {
  const head = (authorization?: string) =>
    fetch(
      `${url}/store/head`,
      authorization === undefined ? {} : { headers: { authorization } },
    );

  expect((await head()).status).toBe(401);
  expect((await head("Bearer wrong")).status).toBe(401);
  expect((await head(`Bearer ${TOKEN}`)).status).toBe(200);
  expect((await fetch(`${url}/health`)).status).toBe(200);
  const wrong = new MachineSocket({ url, token: "wrong" }, laptop);
  await expect(wrong.join()).rejects.toMatchObject({ status: 401 });
  await wrong.close();
});

test("a machine whose socket stays closed for lostAfterMs is lost and its runs fail", async () => {
  const socket = await connect();
  await announced();

  socket.terminate();

  await vi.waitFor(async () => expect(await stopped()).toEqual(["lost"]));
  await vi.waitFor(() => expect(failed).toEqual(["run-1"]));
});

test("a machine whose socket closes cleanly before it records that it stopped is lost", async () => {
  const socket = await connect();
  await announced();
  await vi.waitFor(() => expect(machines.list()).toHaveLength(1));

  socket.close(1000);

  await vi.waitFor(async () => expect(await stopped()).toEqual(["lost"]));
  await vi.waitFor(() => expect(failed).toEqual(["run-1"]));
});

test("a machine that reconnects within lostAfterMs with the same machine id carries on", async () => {
  const first = await connect();
  await announced();

  first.terminate();
  await new Promise((resolve) => setTimeout(resolve, LOST_AFTER_MS / 4));
  await connect();
  await new Promise((resolve) => setTimeout(resolve, LOST_AFTER_MS * 2));

  expect(await stopped()).toEqual([]);
  expect(failed).toEqual([]);
});
