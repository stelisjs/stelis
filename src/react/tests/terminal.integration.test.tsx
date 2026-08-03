// @vitest-environment happy-dom
// @vitest-environment-options { "url": "http://localhost:5173" }

// The exported terminal against a real server and a real WebSocket: scrollback
// on connect, then live output, and the size the client reports back.
//
// The page is on a port of its own, as a UI declared in `config.ui` is: nothing
// is served on 5173, so a terminal that reached for the page's own origin would
// connect to nothing — and the upgrade is accepted because that origin is
// loopback, which is the whole reason these endpoints need no auth.
//
// The store is in memory — what is under test is the browser half, not the log.

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";
import { CheckpointService } from "../../checkpoints/checkpoint-service.js";
import { buildEventRegistry } from "../../event-store/event.js";
import { EventLog } from "../../event-store/event-log.js";
import { orchidEvents } from "../../orchidEvents.js";
import { PipelineRouter } from "../../pipelines/pipeline-router.js";
import { buildTaskRegistry } from "../../pipelines/runtime.js";
import {
  createOrchidServer,
  type OrchidServer,
  type SessionTerminals,
} from "../../server/server.js";
import { TaskBoard } from "../../tasks/task-board.js";
import { TaskService } from "../../tasks/task-service.js";
import { MemoryStore } from "../../../test/helpers/memory-store.js";
import { mount, waitFor, type Mounted } from "../../../test/helpers/react.js";
import { OrchidProvider, SessionTerminal } from "../index.js";

const TASK_ID = "019fc276-c32d-7572-854b-20c8da75d769";

// A session host with one terminal, which is the one the component addresses.
class StubSessions implements SessionTerminals {
  #listeners = new Set<(chunk: string) => void>();
  resizes: { cols: number; rows: number }[] = [];
  inputs: string[] = [];

  has(name: string) {
    return name === TASK_ID;
  }
  scrollback() {
    return ["from-scrollback"];
  }
  subscribe(_name: string, listener: (chunk: string) => void) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }
  input(_name: string, data: string) {
    this.inputs.push(data);
  }
  resize(_name: string, cols: number, rows: number) {
    this.resizes.push({ cols, rows });
  }
  emit(chunk: string) {
    for (const listener of this.#listeners) listener(chunk);
  }
  snapshot() {
    return [{ taskId: TASK_ID, taskType: "implement", status: "running" as const }];
  }
}

let sessions: StubSessions;
let server: OrchidServer;
let base: string;
let mounted: Mounted | undefined;

beforeEach(async () => {
  const registry = buildEventRegistry(orchidEvents);
  const log = new EventLog({ store: new MemoryStore(), registry });
  const taskBoard = new TaskBoard({ log });
  await taskBoard.start();
  const pipelineRouter = new PipelineRouter({ log, pipelines: [] });
  await pipelineRouter.start();
  sessions = new StubSessions();
  server = createOrchidServer({
    log,
    events: registry,
    pipelineRouter,
    taskService: new TaskService({ log, taskBoard, taskRegistry: buildTaskRegistry() }),
    checkpoints: new CheckpointService({
      log,
      taskBoard,
      projectRoot: mkdtempSync(join(tmpdir(), "orchid-ui-terminal-")),
    }),
    sessions,
  });
  base = `http://127.0.0.1:${await server.listen(0)}`;
});

afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  await server.close();
});

// What xterm has rendered, which is where the socket's chunks end up.
function rendered(node: Mounted, testId: string): string {
  const rows = node.container.querySelector(`[data-testid="${testId}"] .xterm-rows`);
  return rows?.textContent ?? "";
}

test("a session terminal in a UI on another port connects and shows scrollback", async () => {
  mounted = await mount(
    <OrchidProvider url={base} app="issues">
      <SessionTerminal taskId={TASK_ID} />
    </OrchidProvider>,
  );

  await waitFor(() => rendered(mounted!, `terminal-${TASK_ID}`).includes("from-scrollback"));

  // And then live output, on the same socket.
  sessions.emit("still-working");
  await waitFor(() => rendered(mounted!, `terminal-${TASK_ID}`).includes("still-working"));

  // The size the PTY is told on connect: the write half of the protocol, from a
  // page the server never served.
  expect(sessions.resizes.length).toBeGreaterThan(0);
});
