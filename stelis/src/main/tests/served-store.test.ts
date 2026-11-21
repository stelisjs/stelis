import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { ApiClient } from "../../adapters/api-client/client.js";
import { ApiEventStore } from "../../adapters/api-client/event-store.js";
import { tokenCheck } from "../../adapters/http/access.js";
import { createStelisServer, type StelisServer } from "../../adapters/http/app.js";
import { storeRoutes } from "../../adapters/http/store-routes.js";
import {
  buildEventRegistry,
  event,
  type Envelope,
} from "../../core/eventsourcing/definitions/event.js";
import { EventLog } from "../../core/eventsourcing/services/event-log.js";
import { MemorySignals } from "../../core/runs/services/memory-signals.js";
import type { RunService } from "../../core/runs/services/run-service.js";
import { MemoryStore } from "../../testing/memory-store.js";
import { servedStore } from "../stores.js";

const Noted = event("Noted", z.object({ n: z.number() }));
const registry = buildEventRegistry({ Noted });
const TOKEN = "machine-secret";

let server: StelisServer;
let url: string;
let api: EventLog;
const stops: (() => void | Promise<void>)[] = [];

beforeEach(async () => {
  const store = new MemoryStore();
  api = new EventLog({ store, registry });
  server = createStelisServer({
    log: api,
    runService: {} as RunService,
    store: storeRoutes({
      store: servedStore(api, store),
      runLogs: { append: async () => {}, read: async () => [] },
      signals: new MemorySignals(),
      checkToken: tokenCheck(TOKEN),
    }),
  });
  url = `http://127.0.0.1:${await server.listen()}/api`;
});

afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) {
    await stop();
  }
  await server.close();
});

function machineLog(): EventLog {
  return new EventLog({
    store: new ApiEventStore(new ApiClient({ url, token: TOKEN })),
    registry,
  });
}

test("an append a machine sends over HTTP reaches the API process's subscribers", async () => {
  const seen: Envelope[] = [];
  api.subscribe((envelope) => {
    seen.push(envelope);
  });

  const [sent] = await machineLog().append(Noted.create({ n: 1 }), { origin: "laptop" });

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
    fetch(`${url}/store/head`, authorization === undefined ? {} : { headers: { authorization } });

  expect((await head()).status).toBe(401);
  expect((await head("Bearer wrong")).status).toBe(401);
  expect((await head(`Bearer ${TOKEN}`)).status).toBe(200);
  expect((await fetch(`${url}/health`)).status).toBe(200);
});
