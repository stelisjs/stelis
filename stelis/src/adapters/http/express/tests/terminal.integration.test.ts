import { once } from "node:events";
import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
import WebSocket from "ws";
import { buildEventRegistry } from "../../../../core/eventsourcing/definitions/event.js";
import { EventLog } from "../../../../core/eventsourcing/services/event-log.js";
import { stelisEvents } from "../../../../core/system/events/stelis-events.js";
import { RunBoard } from "../../../../core/runs/services/run-board.js";
import { RunService } from "../../../../core/runs/services/run-service.js";
import { MemoryStore } from "../../../../testing/memory-store.js";
import { createStelisServer, type StelisServer } from "../app.js";
import {
  replayThenFollow,
  type SessionTerminals,
} from "../../../../core/runs/services/terminals.js";
import { openLiveStream } from "../../../../../test/helpers/live-stream.js";

class StubSessions implements SessionTerminals {
  inputs: string[] = [];
  resizes: { cols: number; rows: number }[] = [];
  listeners = new Set<(chunk: string) => void>();
  changeListeners = new Set<() => void>();
  status: "running" | "exited" = "running";

  has(name: string) {
    return name === "run-1";
  }
  scrollback() {
    return ["scroll-1 ", "scroll-2 "];
  }
  subscribe(_name: string, listener: (chunk: string) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  attach(name: string, listener: (chunk: string) => void) {
    return replayThenFollow(this, name, listener);
  }
  input(_name: string, data: string) {
    this.inputs.push(data);
  }
  resize(_name: string, cols: number, rows: number) {
    this.resizes.push({ cols, rows });
  }
  emit(chunk: string) {
    for (const listener of this.listeners) {
      listener(chunk);
    }
  }
  snapshot() {
    return [{ runId: "run-1", runType: "implement", status: this.status }];
  }
  onChange(listener: () => void) {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }
  change(status: "running" | "exited") {
    this.status = status;
    for (const listener of this.changeListeners) {
      listener();
    }
  }
}

let stub: StubSessions;
let server: StelisServer;
let base: string;
let services: Pick<
  Parameters<typeof createStelisServer>[0],
  "log" | "runService"
>;

beforeEach(async () => {
  const log = new EventLog({
    store: new MemoryStore(),
    registry: buildEventRegistry(stelisEvents),
  });
  const runBoard = new RunBoard({ log });
  await runBoard.start();
  services = {
    log,
    runService: new RunService({
      log,
      runBoard,
      isCommandRunning: () => true,
    }),
  };
  stub = new StubSessions();
  server = createStelisServer({ ...services, sessions: stub });
  base = `http://127.0.0.1:${await server.listen(0)}`;
});

afterEach(async () => {
  await server.close();
});

const wsBase = () => base.replace(/^http/, "ws");
const sessionUrl = () => `${wsBase()}/api/runs/run-1/terminal`;

function record(socket: WebSocket): () => string {
  let received = "";
  socket.on("message", (raw) => {
    received += String(raw);
  });
  return () => received;
}

const until = async (done: () => boolean): Promise<void> => {
  const deadline = Date.now() + 5_000;
  while (!done()) {
    if (Date.now() > deadline) {
      throw new Error("timed out");
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

describe("the terminals list on the live stream", () => {
  test("is sent once asked for, again once per burst of changes, and no more once dropped", async () => {
    const stream = await openLiveStream(base);
    expect(await stream.next()).toEqual({ type: "caught-up" });
    expect(stub.changeListeners.size).toBe(0);

    stream.request({ type: "terminals", watch: true });
    expect(await stream.next()).toEqual({
      type: "terminals",
      terminals: [{ runId: "run-1", runType: "implement", status: "running" }],
    });
    stub.change("running");
    stub.change("exited");
    expect(await stream.next()).toEqual({
      type: "terminals",
      terminals: [{ runId: "run-1", runType: "implement", status: "exited" }],
    });

    stream.request({ type: "terminals", watch: false });
    await until(() => stub.changeListeners.size === 0);
    await stream.close();
  });

  test("stops watching when the connection closes", async () => {
    const stream = await openLiveStream(base);
    stream.request({ type: "terminals", watch: true });
    await until(() => stub.changeListeners.size === 1);
    await stream.close();
    await until(() => stub.changeListeners.size === 0);
  });

  test("is empty when the server was composed without a terminal host", async () => {
    const bare = createStelisServer(services);
    const barePort = await bare.listen(0);
    try {
      const stream = await openLiveStream(`http://127.0.0.1:${barePort}`);
      stream.request({ type: "terminals", watch: true });
      expect(await stream.take(2)).toEqual([
        { type: "caught-up" },
        { type: "terminals", terminals: [] },
      ]);
      await stream.close();
    } finally {
      await bare.close();
    }
  });
});

describe("the terminal WebSocket", () => {
  test("sends scrollback, then live output, and forwards input and resize but drops malformed frames", async () => {
    const socket = new WebSocket(sessionUrl(), {
      origin: "http://localhost:1235",
    });
    const received = record(socket);
    await once(socket, "open");

    await until(() => received().includes("scroll-2"));
    stub.emit("agent output");
    await until(() => received().includes("agent output"));

    socket.send(JSON.stringify({ type: "input", data: "y\r" }));
    socket.send(JSON.stringify({ type: "resize", cols: 120, rows: 40 }));
    socket.send("not json");
    socket.send(JSON.stringify({ type: "input", data: 42 }));

    await until(() => stub.inputs.length > 0 && stub.resizes.length > 0);
    expect(stub.inputs).toEqual(["y\r"]);
    expect(stub.resizes).toEqual([{ cols: 120, rows: 40 }]);

    socket.close();
  });

  test("refuses an upgrade from a foreign origin, and nothing is written", async () => {
    const socket = new WebSocket(sessionUrl(), {
      origin: "http://evil.example",
    });
    const [error] = (await once(socket, "error")) as [Error];

    expect(error.message).toContain("403");
    expect(stub.listeners.size).toBe(0);
    expect(stub.inputs).toEqual([]);
  });

  test("refuses an upgrade with no Origin header", async () => {
    const socket = new WebSocket(sessionUrl());
    const [error] = (await once(socket, "error")) as [Error];

    expect(error.message).toContain("403");
    expect(stub.listeners.size).toBe(0);
  });

  test("answers 404 for a path with no socket", async () => {
    const socket = new WebSocket(`${wsBase()}/api/nothing`, {
      origin: "http://localhost:1235",
    });
    const [error] = (await once(socket, "error")) as [Error];

    expect(error.message).toContain("404");
  });

  test("answers 404 for a run with no terminal", async () => {
    const socket = new WebSocket(`${wsBase()}/api/runs/run-99/terminal`, {
      origin: "http://localhost:1235",
    });
    const [error] = (await once(socket, "error")) as [Error];

    expect(error.message).toContain("404");
  });
});
