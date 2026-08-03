// The terminal endpoint and its security boundary, for both PTY hosts. A
// WebSocket upgrade is not subject to CORS and the express middleware never runs
// for one, so the origin check in the upgrade handler is all there is — these
// tests are what hold it.
//
// The store is in memory: what is under test is the HTTP surface, not the log.

import { once } from "node:events";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import WebSocket from "ws";
import { CheckpointService } from "../../checkpoints/checkpoint-service.js";
import { buildEventRegistry } from "../../event-store/event.js";
import { EventLog } from "../../event-store/event-log.js";
import { orchidEvents } from "../../orchidEvents.js";
import { PipelineRouter } from "../../pipelines/pipeline-router.js";
import { buildTaskRegistry } from "../../pipelines/runtime.js";
import { TaskBoard } from "../../tasks/task-board.js";
import { TaskService } from "../../tasks/task-service.js";
import { MemoryStore } from "../../../test/helpers/memory-store.js";
import {
  createOrchidServer,
  type LaunchTerminals,
  type OrchidServer,
  type SessionTerminals,
} from "../server.js";

// A PTY host with one terminal, recording everything the endpoint forwards.
// Both hosts look the same to this endpoint, so one stub covers both.
class StubTerminals {
  inputs: string[] = [];
  resizes: { cols: number; rows: number }[] = [];
  listeners = new Set<(chunk: string) => void>();

  constructor(readonly name: string) {}

  has(name: string) {
    return name === this.name;
  }
  scrollback() {
    return ["scroll-1 ", "scroll-2 "];
  }
  subscribe(_name: string, listener: (chunk: string) => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  input(_name: string, data: string) {
    this.inputs.push(data);
  }
  resize(_name: string, cols: number, rows: number) {
    this.resizes.push({ cols, rows });
  }
  emit(chunk: string) {
    for (const listener of this.listeners) listener(chunk);
  }
}

class StubLaunch extends StubTerminals implements LaunchTerminals {
  constructor() {
    super("worker");
  }
  snapshot() {
    return [{ name: "worker", status: "running" as const, restarts: 0 }];
  }
}

class StubSessions extends StubTerminals implements SessionTerminals {
  constructor() {
    super("task-1");
  }
  snapshot() {
    return [
      { taskId: "task-1", taskType: "implement", status: "running" as const },
    ];
  }
}

let stub: StubLaunch;
let sessionStub: StubSessions;
let server: OrchidServer;
let base: string;
// The services this suite is not about, so a second server — one composed
// without a PTY host — can be stood up from the same pieces.
let services: Pick<
  Parameters<typeof createOrchidServer>[0],
  "log" | "events" | "pipelineRouter" | "taskService" | "checkpoints"
>;

beforeEach(async () => {
  const log = new EventLog({ store: new MemoryStore(), registry: buildEventRegistry(orchidEvents) });
  const taskBoard = new TaskBoard({ log });
  await taskBoard.start();
  const pipelineRouter = new PipelineRouter({ log, pipelines: [] });
  await pipelineRouter.start();
  services = {
    log,
    events: buildEventRegistry(orchidEvents),
    pipelineRouter,
    taskService: new TaskService({ log, taskBoard, taskRegistry: buildTaskRegistry() }),
    checkpoints: new CheckpointService({ log, taskBoard, projectRoot: mkdtempSync(join(tmpdir(), "orchid-launch-srv-")) }),
  };
  stub = new StubLaunch();
  sessionStub = new StubSessions();
  server = createOrchidServer({ ...services, launch: stub, sessions: sessionStub });
  base = `http://127.0.0.1:${await server.listen(0)}`;
});

afterEach(async () => {
  await server.close();
});

const wsBase = () => base.replace(/^http/, "ws");
const terminalUrl = () => `${wsBase()}/api/launch/worker/terminal`;
const sessionUrl = () => `${wsBase()}/api/sessions/task-1/terminal`;

// Collects everything the socket receives into one string.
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
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

describe("GET /api/launch", () => {
  test("serves the launch host's snapshot", async () => {
    const response = await fetch(`${base}/api/launch`);
    expect(await response.json()).toEqual({
      launch: [{ name: "worker", status: "running", restarts: 0 }],
    });
  });
});

describe("the terminal WebSocket", () => {
  test("sends scrollback, then live output, and forwards input and resize", async () => {
    const socket = new WebSocket(terminalUrl(), { origin: "http://localhost:1235" });
    const received = record(socket);
    await once(socket, "open");

    await until(() => received().includes("scroll-2"));
    stub.emit("live-1");
    await until(() => received().includes("live-1"));

    socket.send(JSON.stringify({ type: "input", data: "y\r" }));
    socket.send(JSON.stringify({ type: "resize", cols: 120, rows: 40 }));
    // Neither valid JSON nor the declared shape may reach the PTY.
    socket.send("not json");
    socket.send(JSON.stringify({ type: "input", data: 42 }));

    await until(() => stub.inputs.length > 0 && stub.resizes.length > 0);
    expect(stub.inputs).toEqual(["y\r"]);
    expect(stub.resizes).toEqual([{ cols: 120, rows: 40 }]);

    socket.close();
  });

  test("refuses an upgrade from a foreign origin, and nothing is written", async () => {
    const socket = new WebSocket(terminalUrl(), { origin: "http://evil.example" });
    const [error] = (await once(socket, "error")) as [Error];

    expect(error.message).toContain("403");
    expect(stub.listeners.size).toBe(0);
    expect(stub.inputs).toEqual([]);
  });

  test("refuses an upgrade with no Origin header", async () => {
    const socket = new WebSocket(terminalUrl());
    const [error] = (await once(socket, "error")) as [Error];

    expect(error.message).toContain("403");
    expect(stub.listeners.size).toBe(0);
  });

  test("answers 404 for an entry that does not exist", async () => {
    const socket = new WebSocket(`${wsBase()}/api/launch/nope/terminal`, {
      origin: "http://localhost:1235",
    });
    const [error] = (await once(socket, "error")) as [Error];

    expect(error.message).toContain("404");
  });
});

describe("GET /api/sessions", () => {
  test("serves the session host's snapshot", async () => {
    const response = await fetch(`${base}/api/sessions`);
    expect(await response.json()).toEqual({
      sessions: [{ taskId: "task-1", taskType: "implement", status: "running" }],
    });
  });

  test("is an empty list when the server was composed without a session host", async () => {
    const bare = createOrchidServer(services);
    const barePort = await bare.listen(0);
    try {
      const response = await fetch(`http://127.0.0.1:${barePort}/api/sessions`);
      expect(await response.json()).toEqual({ sessions: [] });
    } finally {
      await bare.close();
    }
  });
});

// The same endpoint addressed by task id: the path picks the host, and
// everything after it — the origin check above all — is one code path.
describe("the session terminal WebSocket", () => {
  test("streams a session's terminal and forwards input", async () => {
    const socket = new WebSocket(sessionUrl(), { origin: "http://localhost:1235" });
    const received = record(socket);
    await once(socket, "open");

    await until(() => received().includes("scroll-2"));
    sessionStub.emit("agent output");
    await until(() => received().includes("agent output"));

    socket.send(JSON.stringify({ type: "input", data: "y\r" }));
    await until(() => sessionStub.inputs.length > 0);
    expect(sessionStub.inputs).toEqual(["y\r"]);
    // The two hosts are addressed separately: nothing crossed over.
    expect(stub.inputs).toEqual([]);

    socket.close();
  });

  test("refuses an upgrade from a foreign origin, and nothing is written", async () => {
    const socket = new WebSocket(sessionUrl(), { origin: "http://evil.example" });
    const [error] = (await once(socket, "error")) as [Error];

    expect(error.message).toContain("403");
    expect(sessionStub.listeners.size).toBe(0);
    expect(sessionStub.inputs).toEqual([]);
  });

  test("answers 404 for a task with no session", async () => {
    const socket = new WebSocket(`${wsBase()}/api/sessions/task-99/terminal`, {
      origin: "http://localhost:1235",
    });
    const [error] = (await once(socket, "error")) as [Error];

    expect(error.message).toContain("404");
  });
});
