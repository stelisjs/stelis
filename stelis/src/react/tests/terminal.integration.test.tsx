// @vitest-environment happy-dom
// @vitest-environment-options { "url": "http://localhost:5173" }

import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { buildEventRegistry } from "../../core/eventsourcing/definitions/event.js";
import { EventLog } from "../../core/eventsourcing/services/event-log.js";
import { stelisEvents } from "../../core/system/events/stelis-events.js";
import {
  createStelisServer,
  type StelisServer,
} from "../../adapters/http/express/app.js";
import {
  replayThenFollow,
  type SessionTerminals,
} from "../../core/runs/services/terminals.js";
import { RunBoard } from "../../core/runs/services/run-board.js";
import { RunService } from "../../core/runs/services/run-service.js";
import { MemoryStore } from "../../testing/memory-store.js";
import { mount, waitFor, type Mounted } from "../../../test/helpers/react.js";
import { StelisProvider, SessionTerminal } from "../index.js";

const RUN_ID = "019fc276-c32d-7572-854b-20c8da75d769";

class StubSessions implements SessionTerminals {
  #listeners = new Set<(chunk: string) => void>();
  resizes: { cols: number; rows: number }[] = [];
  inputs: string[] = [];

  has(name: string) {
    return name === RUN_ID;
  }
  scrollback() {
    return ["from-scrollback"];
  }
  subscribe(_name: string, listener: (chunk: string) => void) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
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
    for (const listener of this.#listeners) {
      listener(chunk);
    }
  }
  snapshot() {
    return [
      { runId: RUN_ID, runType: "implement", status: "running" as const },
    ];
  }
  onChange() {
    return () => {};
  }
}

let sessions: StubSessions;
let server: StelisServer;
let base: string;
let mounted: Mounted | undefined;

beforeEach(async () => {
  const registry = buildEventRegistry(stelisEvents);
  const log = new EventLog({ store: new MemoryStore(), registry });
  const runBoard = new RunBoard({ log });
  await runBoard.start();
  sessions = new StubSessions();
  server = createStelisServer({
    log,
    runService: new RunService({
      log,
      runBoard,
      isCommandRunning: () => true,
    }),
    sessions,
  });
  base = `http://127.0.0.1:${await server.listen(0)}`;
});

afterEach(async () => {
  vi.restoreAllMocks();
  await mounted?.unmount();
  mounted = undefined;
  await server.close();
});

function rendered(node: Mounted, testId: string): string {
  const rows = node.container.querySelector(
    `[data-testid="${testId}"] .xterm-rows`,
  );
  return rows?.textContent ?? "";
}

test("a session terminal in a UI on another port shows scrollback, then live output, and reports its size", async () => {
  mounted = await mount(
    <StelisProvider url={base} app="issues">
      <SessionTerminal runId={RUN_ID} />
    </StelisProvider>,
  );

  await waitFor(() =>
    rendered(mounted!, `terminal-${RUN_ID}`).includes("from-scrollback"),
  );

  sessions.emit("still-working");
  await waitFor(() =>
    rendered(mounted!, `terminal-${RUN_ID}`).includes("still-working"),
  );

  expect(sessions.resizes.length).toBeGreaterThan(0);
});

test("focus reports follow the page, so focusing the terminal itself reports nothing", async () => {
  const pageFocused = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  mounted = await mount(
    <StelisProvider url={base} app="issues">
      <SessionTerminal runId={RUN_ID} />
    </StelisProvider>,
  );
  await waitFor(() =>
    rendered(mounted!, `terminal-${RUN_ID}`).includes("from-scrollback"),
  );
  const focusReports = () =>
    sessions.inputs.filter((data) => data === "\x1b[I" || data === "\x1b[O");

  sessions.emit("\x1b[?1004h");
  await waitFor(() => focusReports().length > 0);
  const textarea = mounted.container.querySelector("textarea")!;
  textarea.focus();
  textarea.blur();
  textarea.focus();

  pageFocused.mockReturnValue(false);
  window.dispatchEvent(new Event("blur"));
  await waitFor(() => focusReports().length > 1);

  expect(focusReports()).toEqual(["\x1b[I", "\x1b[O"]);
});
