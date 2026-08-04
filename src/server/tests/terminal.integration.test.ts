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
import {
  createOrchidServer,
  type OrchidServer,
  type SessionReopens,
  type SessionTerminals,
} from "../server.js";
import type { ReopenRefusal } from "../../sessions/session-host.js";

// A session host with one terminal, recording everything the endpoint forwards.
class StubSessions implements SessionTerminals {
  inputs: string[] = [];
  resizes: { cols: number; rows: number }[] = [];
  listeners = new Set<(chunk: string) => void>();

  has(name: string) {
    return name === "task-1";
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
  snapshot() {
    return [{ taskId: "task-1", taskType: "implement", status: "running" as const }];
  }
}

let stub: StubSessions;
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
    checkpoints: new CheckpointService({ log, taskBoard, projectRoot: mkdtempSync(join(tmpdir(), "orchid-terminal-srv-")) }),
  };
  stub = new StubSessions();
  server = createOrchidServer({ ...services, sessions: stub });
  base = `http://127.0.0.1:${await server.listen(0)}`;
});

afterEach(async () => {
  await server.close();
});

const wsBase = () => base.replace(/^http/, "ws");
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

describe("GET /api/sessions", () => {
  test("serves the session host's snapshot", async () => {
    const response = await fetch(`${base}/api/sessions`);
    expect(await response.json()).toEqual({
      sessions: [{ taskId: "task-1", taskType: "implement", status: "running" }],
      reopenable: [],
    });
  });

  test("is an empty list when the server was composed without a session host", async () => {
    const bare = createOrchidServer(services);
    const barePort = await bare.listen(0);
    try {
      const response = await fetch(`http://127.0.0.1:${barePort}/api/sessions`);
      expect(await response.json()).toEqual({ sessions: [], reopenable: [] });
    } finally {
      await bare.close();
    }
  });
});

// The reopen seam answered by hand: what is under test is the mapping of each
// refusal to its status, not the host that decides them.
class StubReopens implements SessionReopens {
  reopened: string[] = [];
  refusal: ReopenRefusal | undefined;

  reopenableTypes() {
    return ["implement"];
  }
  reopen(taskId: string) {
    if (this.refusal !== undefined) return this.refusal;
    this.reopened.push(taskId);
    return undefined;
  }
}

describe("POST /api/sessions/:taskId/reopen", () => {
  let reopens: StubReopens;
  let reopenBase: string;
  let reopenServer: OrchidServer;

  beforeEach(async () => {
    reopens = new StubReopens();
    reopenServer = createOrchidServer({ ...services, sessions: stub, reopens });
    reopenBase = `http://127.0.0.1:${await reopenServer.listen(0)}`;
  });

  afterEach(async () => {
    await reopenServer.close();
  });

  const reopen = (taskId = "task-1") =>
    fetch(`${reopenBase}/api/sessions/${taskId}/reopen`, { method: "POST" });

  test("lists the reopenable task types beside the snapshot", async () => {
    const response = await fetch(`${reopenBase}/api/sessions`);
    expect(await response.json()).toMatchObject({ reopenable: ["implement"] });
  });

  test("201 hands the task id to the host", async () => {
    const response = await reopen();
    expect(response.status).toBe(201);
    expect(reopens.reopened).toEqual(["task-1"]);
  });

  test.each([
    ["unknown-task", 404, "unknown_task"],
    ["not-declared", 404, "not_reopenable"],
    ["not-finished", 409, "run_not_finished"],
    ["already-open", 409, "terminal_open"],
    ["unavailable", 503, "shutting_down"],
  ] as const)("a %s refusal answers %i %s", async (refusal, status, code) => {
    reopens.refusal = refusal;
    const response = await reopen();
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ error: { code } });
  });

  test("404s when the server was composed without the reopen seam", async () => {
    const response = await fetch(`${base}/api/sessions/task-1/reopen`, { method: "POST" });
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: { code: "not_reopenable" } });
  });
});

describe("the terminal WebSocket", () => {
  test("sends scrollback, then live output, and forwards input and resize", async () => {
    const socket = new WebSocket(sessionUrl(), { origin: "http://localhost:1235" });
    const received = record(socket);
    await once(socket, "open");

    await until(() => received().includes("scroll-2"));
    stub.emit("agent output");
    await until(() => received().includes("agent output"));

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
    const socket = new WebSocket(sessionUrl(), { origin: "http://evil.example" });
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

  test("answers 404 for a task with no session", async () => {
    const socket = new WebSocket(`${wsBase()}/api/sessions/task-99/terminal`, {
      origin: "http://localhost:1235",
    });
    const [error] = (await once(socket, "error")) as [Error];

    expect(error.message).toContain("404");
  });
});
