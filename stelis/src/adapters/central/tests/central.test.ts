import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import {
  buildEventRegistry,
  event,
  type Envelope,
} from "../../../core/eventsourcing/definitions/event.js";
import { EventLog } from "../../../core/eventsourcing/services/event-log.js";
import { eventLogStoreContract } from "../../../core/eventsourcing/tests/event-log-store-contract.js";
import { startCentralServer, type CentralServer } from "../../../testing/central-server.js";
import { CentralEventStore } from "../event-store.js";
import { CentralApiError, CentralHttp } from "../http.js";
import { CentralRunLogs } from "../run-log-store.js";
import { CentralSignals } from "../signals.js";

let server: CentralServer;
const stops: (() => void | Promise<void>)[] = [];

beforeEach(async () => {
  server = await startCentralServer({ app: "tiles", token: "secret" });
});

afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) {
    await stop();
  }
  await server.close();
});

function http(token = server.token): CentralHttp {
  return new CentralHttp({ url: server.url, app: server.app, token });
}

describe("the event log store contract", () => {
  eventLogStoreContract((options) => new CentralEventStore(http(), options));
});

test("a request with the wrong app token is refused", async () => {
  const append = new CentralEventStore(http("wrong")).append({
    events: [{ type: "Noted", payload: {}, metadata: {} }],
  });

  await expect(append).rejects.toBeInstanceOf(CentralApiError);
  await expect(append).rejects.toMatchObject({ status: 401 });
  expect(server.store.committed).toEqual([]);
});

test("a dropped watch reconnects and the log reads from its last position", async () => {
  const Noted = event("Noted", z.object({ n: z.number() }));
  const log = new EventLog({
    store: new CentralEventStore(http()),
    registry: buildEventRegistry({ Noted }),
  });
  const seen: number[] = [];
  log.subscribe((envelope: Envelope) => {
    seen.push((envelope.payload as { n: number }).n);
  });
  stops.push(await log.follow());
  const writer = new EventLog({
    store: server.store,
    registry: buildEventRegistry({ Noted }),
  });

  await writer.append(Noted.create({ n: 1 }), { origin: "test" });
  await vi.waitFor(() => expect(seen).toEqual([1]));
  server.dropStreams();
  await writer.append(Noted.create({ n: 2 }), { origin: "test" });
  await writer.append(Noted.create({ n: 3 }), { origin: "test" });

  await vi.waitFor(() => expect(seen).toEqual([1, 2, 3]), { timeout: 3_000 });
});

test("run logs are appended and read back in order", async () => {
  const runLogs = new CentralRunLogs(http());

  await runLogs.append("run/1", ["a", "b"]);
  await runLogs.append("run/1", []);
  await runLogs.append("run/1", ["c"]);

  expect(await runLogs.read("run/1")).toEqual(["a", "b", "c"]);
  expect(await runLogs.read("other")).toEqual([]);
  expect(server.runLogs.get("run/1")).toEqual(["a", "b", "c"]);
});

test("signals reach a subscriber on another connection, also after the stream drops", async () => {
  const listening = new CentralSignals(http());
  const publishing = new CentralSignals(http());
  stops.push(
    () => listening.close(),
    () => publishing.close(),
  );
  const received: unknown[] = [];
  const unsubscribe = listening.subscribe("machines", (message) => received.push(message));
  stops.push(unsubscribe);

  await vi.waitFor(async () => {
    await publishing.publish("machines", { n: 1 });
    expect(received).toContainEqual({ n: 1 });
  });
  server.dropStreams();
  await vi.waitFor(
    async () => {
      await publishing.publish("machines", { n: 2 });
      expect(received).toContainEqual({ n: 2 });
    },
    { timeout: 3_000 },
  );
});
