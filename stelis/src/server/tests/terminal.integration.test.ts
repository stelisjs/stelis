import { once } from "node:events";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import WebSocket from "ws";
import { buildEventRegistry } from "../../event-store/event.js";
import { EventLog } from "../../event-store/event-log.js";
import { stelisEvents } from "../../stelisEvents.js";
import { RunBoard } from "../../runs/run-board.js";
import { RunService } from "../../runs/run-service.js";
import { MemoryStore } from "../../../test/helpers/memory-store.js";
import {
  createStelisServer,
  type StelisServer,
  type SessionReopens,
  type SessionTerminals,
} from "../server.js";
import type { ReopenRefusal } from "../../runs/terminal.js";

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
    return [{ runId: "run-1", runType: "implement", status: this.status }];
  }
  onChange(listener: () => void) {
    this.changeListeners.add(listener);
    return () => this.changeListeners.delete(listener);
  }
  change(status: "running" | "exited") {
    this.status = status;
    for (const listener of this.changeListeners) listener();
  }
}

let stub: StubSessions;
let server: StelisServer;
let base: string;
let services: Pick<Parameters<typeof createStelisServer>[0], "log" | "events" | "runService">;

beforeEach(async () => {
  const log = new EventLog({
    store: new MemoryStore(),
    registry: buildEventRegistry(stelisEvents),
  });
  const runBoard = new RunBoard({ log });
  await runBoard.start();
  services = {
    log,
    events: buildEventRegistry(stelisEvents),
    runService: new RunService({ log, runBoard }),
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
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

describe("GET /api/terminals", () => {
  test("serves the muxed hosts' snapshot", async () => {
    const response = await fetch(`${base}/api/terminals`);
    expect(await response.json()).toEqual({
      terminals: [{ runId: "run-1", runType: "implement", status: "running" }],
    });
  });

  test("is an empty list when the server was composed without a terminal host", async () => {
    const bare = createStelisServer(services);
    const barePort = await bare.listen(0);
    try {
      const response = await fetch(`http://127.0.0.1:${barePort}/api/terminals`);
      expect(await response.json()).toEqual({ terminals: [] });
    } finally {
      await bare.close();
    }
  });
});

describe("GET /api/terminals/stream", () => {
  async function* snapshots(res: Response): AsyncGenerator<unknown> {
    const decoder = new TextDecoder();
    let buffered = "";
    for await (const chunk of res.body!) {
      buffered += decoder.decode(chunk, { stream: true });
      let end: number;
      while ((end = buffered.indexOf("\n\n")) !== -1) {
        const frame = buffered.slice(0, end);
        buffered = buffered.slice(end + 2);
        if (frame.startsWith("data: ")) yield JSON.parse(frame.slice("data: ".length));
      }
    }
  }

  test("sends the snapshot on connect and again once per burst of changes", async () => {
    const controller = new AbortController();
    const res = await fetch(`${base}/api/terminals/stream`, { signal: controller.signal });
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    const frames = snapshots(res);
    expect((await frames.next()).value).toEqual({
      terminals: [{ runId: "run-1", runType: "implement", status: "running" }],
    });
    stub.change("running");
    stub.change("exited");
    expect((await frames.next()).value).toEqual({
      terminals: [{ runId: "run-1", runType: "implement", status: "exited" }],
    });
    controller.abort();
    await until(() => stub.changeListeners.size === 0);
  });

  test("sends an empty list when the server was composed without a terminal host", async () => {
    const bare = createStelisServer(services);
    const barePort = await bare.listen(0);
    const controller = new AbortController();
    try {
      const res = await fetch(`http://127.0.0.1:${barePort}/api/terminals/stream`, {
        signal: controller.signal,
      });
      expect((await snapshots(res).next()).value).toEqual({ terminals: [] });
    } finally {
      controller.abort();
      await bare.close();
    }
  });
});

class StubReopens implements SessionReopens {
  reopened: string[] = [];
  refusal: ReopenRefusal | undefined;

  reopen(runId: string) {
    if (this.refusal !== undefined) return this.refusal;
    this.reopened.push(runId);
    return undefined;
  }
}

describe("POST /api/runs/:runId/reopen", () => {
  let reopens: StubReopens;
  let reopenBase: string;
  let reopenServer: StelisServer;

  beforeEach(async () => {
    reopens = new StubReopens();
    reopenServer = createStelisServer({ ...services, sessions: stub, reopens });
    reopenBase = `http://127.0.0.1:${await reopenServer.listen(0)}`;
  });

  afterEach(async () => {
    await reopenServer.close();
  });

  const reopen = (runId = "run-1") =>
    fetch(`${reopenBase}/api/runs/${runId}/reopen`, { method: "POST" });

  test("201 hands the run id to the host", async () => {
    const response = await reopen();
    expect(response.status).toBe(201);
    expect(reopens.reopened).toEqual(["run-1"]);
  });

  test.each([
    ["unknown-run", 404, "unknown_run"],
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
    const response = await fetch(`${base}/api/runs/run-1/reopen`, { method: "POST" });
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ error: { code: "not_reopenable" } });
  });
});

describe("the terminal WebSocket", () => {
  test("sends scrollback, then live output, and forwards input and resize but drops malformed frames", async () => {
    const socket = new WebSocket(sessionUrl(), { origin: "http://localhost:1235" });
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

  test("answers 404 for a run with no terminal", async () => {
    const socket = new WebSocket(`${wsBase()}/api/runs/run-99/terminal`, {
      origin: "http://localhost:1235",
    });
    const [error] = (await once(socket, "error")) as [Error];

    expect(error.message).toContain("404");
  });
});
