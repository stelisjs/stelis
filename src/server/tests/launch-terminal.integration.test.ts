// The terminal endpoint and its security boundary. A WebSocket upgrade is not
// subject to CORS and the express middleware never runs for one, so the origin
// check in the upgrade handler is all there is — these tests are what hold it.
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
import { createOrchidServer, type LaunchTerminals, type OrchidServer } from "../server.js";

// A launch host with one entry, recording everything the endpoint forwards.
class StubTerminals implements LaunchTerminals {
  inputs: string[] = [];
  resizes: { cols: number; rows: number }[] = [];
  listeners = new Set<(chunk: string) => void>();

  snapshot() {
    return [{ name: "worker", status: "running" as const, restarts: 0 }];
  }
  has(name: string) {
    return name === "worker";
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

let stub: StubTerminals;
let server: OrchidServer;
let base: string;

beforeEach(async () => {
  const log = new EventLog({ store: new MemoryStore(), registry: buildEventRegistry(orchidEvents) });
  const taskBoard = new TaskBoard({ log });
  await taskBoard.start();
  const pipelineRouter = new PipelineRouter({ log, pipelines: [] });
  await pipelineRouter.start();
  stub = new StubTerminals();
  server = createOrchidServer({
    log,
    events: buildEventRegistry(orchidEvents),
    pipelineRouter,
    taskService: new TaskService({ log, taskBoard, taskRegistry: buildTaskRegistry() }),
    checkpoints: new CheckpointService({ log, taskBoard, projectRoot: mkdtempSync(join(tmpdir(), "orchid-launch-srv-")) }),
    launch: stub,
  });
  base = `http://127.0.0.1:${await server.listen(0)}`;
});

afterEach(async () => {
  await server.close();
});

const terminalUrl = () => `${base.replace(/^http/, "ws")}/api/launch/worker/terminal`;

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
    const socket = new WebSocket(`${base.replace(/^http/, "ws")}/api/launch/nope/terminal`, {
      origin: "http://localhost:1235",
    });
    const [error] = (await once(socket, "error")) as [Error];

    expect(error.message).toContain("404");
  });
});
