import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";
import { z } from "zod";
import {
  buildEventRegistry,
  event,
  type Envelope,
} from "../../../core/eventsourcing/definitions/event.js";
import { EventLog } from "../../../core/eventsourcing/services/event-log.js";
import {
  eventLogStoreContract,
  watchContract,
} from "../../../core/eventsourcing/tests/event-log-store-contract.js";
import {
  startCentralServer,
  type CentralServer,
} from "../../../testing/central-server.js";
import { ApiEventStore } from "../event-store.js";
import { ApiClientError, ApiClient } from "../client.js";
import { ApiRunLogs } from "../run-log-store.js";
import { ApiSignals } from "../signals.js";
import { MachineSocket, type MachineSocketOptions } from "../machine-socket.js";
import { Machines } from "../../../core/runs/services/machines.js";
import type { RunState } from "../../../core/runs/projections/run-fold.js";
import { stelisEvents } from "../../../core/system/events/stelis-events.js";

let server: CentralServer;
let machines = 0;
const stops: (() => void | Promise<void>)[] = [];

beforeEach(async () => {
  server = await startCentralServer({ app: "tiles", token: "secret" });
  machines = 0;
});

afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) {
    await stop();
  }
  await server.close();
});

function client(token = server.token): ApiClient {
  return new ApiClient({ url: `${server.url}/apps/${server.app}`, token });
}

function socket(
  token = server.token,
  options: MachineSocketOptions = {},
): MachineSocket {
  machines += 1;
  const opened = new MachineSocket(
    { url: `${server.url}/apps/${server.app}`, token },
    {
      machineId: `m${machines}`,
      machine: `machine-${machines}`,
      groups: ["myMac"],
    },
    options,
  );
  stops.push(() => opened.close());
  return opened;
}

describe("the event log store contract", () => {
  eventLogStoreContract((options) => new ApiEventStore(client(), options));
  watchContract(() => new ApiEventStore(client(), { socket: socket() }));
});

test("a request with the wrong app token is refused", async () => {
  const append = new ApiEventStore(client("wrong")).append({
    events: [{ type: "Noted", payload: {}, metadata: {} }],
  });

  await expect(append).rejects.toBeInstanceOf(ApiClientError);
  await expect(append).rejects.toMatchObject({ status: 401 });
  expect(server.store.committed).toEqual([]);
});

test("a socket with the wrong token is refused", async () => {
  await expect(socket("wrong").join()).rejects.toMatchObject({ status: 401 });
  expect(server.machines.list()).toEqual([]);
});

test("a machine joins with its hello and hears which other machines are live", async () => {
  const laptop = socket();
  expect(await laptop.join()).toEqual([]);

  expect(await socket().join()).toEqual([
    { machineId: "m1", machine: "machine-1", groups: ["myMac"] },
  ]);
  await laptop.close();
  await vi.waitFor(() =>
    expect(server.machines.list().map((machine) => machine.machineId)).toEqual([
      "m2",
    ]),
  );
});

test("a dropped socket reconnects and the log reads from its last position", async () => {
  const Noted = event("Noted", z.object({ n: z.number() }));
  const log = new EventLog({
    store: new ApiEventStore(client(), { socket: socket() }),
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
  server.dropSockets();
  await writer.append(Noted.create({ n: 2 }), { origin: "test" });
  await writer.append(Noted.create({ n: 3 }), { origin: "test" });

  await vi.waitFor(() => expect(seen).toEqual([1, 2, 3]), { timeout: 3_000 });
});

test("run logs are appended and read back in order", async () => {
  const runLogs = new ApiRunLogs(client());

  await runLogs.append("run/1", ["a", "b"]);
  await runLogs.append("run/1", []);
  await runLogs.append("run/1", ["c"]);

  expect(await runLogs.read("run/1")).toEqual(["a", "b", "c"]);
  expect(await runLogs.read("other")).toEqual([]);
  expect(server.runLogs.get("run/1")).toEqual(["a", "b", "c"]);
});

test("signals reach a subscriber on another machine's socket, also after the sockets drop", async () => {
  const listening = new ApiSignals(client(), socket());
  const publishing = new ApiSignals(client(), socket());
  stops.push(
    () => listening.close(),
    () => publishing.close(),
  );
  const received: unknown[] = [];
  const unsubscribe = listening.subscribe("machines", (message) =>
    received.push(message),
  );
  stops.push(unsubscribe);

  await vi.waitFor(async () => {
    await publishing.publish("machines", { n: 1 });
    expect(received).toContainEqual({ n: 1 });
  });
  server.dropSockets();
  await vi.waitFor(
    async () => {
      await publishing.publish("machines", { n: 2 });
      expect(received).toContainEqual({ n: 2 });
    },
    { timeout: 3_000 },
  );
});

test("an idle machine sends the API nothing but pings", async () => {
  const link = socket(server.token, { pingMs: 100 });
  const log = new EventLog({
    store: new ApiEventStore(client(), { socket: link }),
    registry: buildEventRegistry(stelisEvents),
  });
  const heard: string[] = [];
  log.subscribe((envelope) => {
    heard.push(envelope.type);
  });
  stops.push(await log.follow());
  const signals = new ApiSignals(client(), link);
  stops.push(signals.subscribe("stelis_terminal_in", () => {}));
  const machine = new Machines({
    log,
    signals,
    commands: () => [],
    runs: { all: (): RunState[] => [], fail: async () => {} },
    link,
  });
  stops.push(() => machine.stop());
  await link.join();
  const connections: boolean[] = [];
  link.onConnection((open) => connections.push(open));
  const self = { machineId: "m1", machine: "machine-1" };
  await machine.announce(
    self,
    ["myMac"],
    { snapshot: () => [], onChange: () => () => {} },
    () => {},
  );
  await vi.waitFor(() => expect(heard).toContain("stelis.MachineStarted"));
  await new Promise((resolve) => setTimeout(resolve, 100));
  const published = vi.spyOn(server.signals, "publish");
  const subscribed = vi.spyOn(server.signals, "subscribe");
  server.requests.length = 0;

  await new Promise((resolve) => setTimeout(resolve, 300));

  expect(server.requests).toEqual([]);
  expect(published).not.toHaveBeenCalled();
  expect(subscribed).not.toHaveBeenCalled();
  expect(connections).toEqual([]);
  expect(server.machines.list().map((live) => live.machineId)).toEqual(["m1"]);
});
