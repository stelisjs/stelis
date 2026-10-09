// @vitest-environment happy-dom

// The dashboard against a real server: real runs and live event updates. Everything the browser would do, minus the browser: the
// app is mounted here rather than loaded over Vite, which
// `dashboard-serving.integration.test.ts` covers.

import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { Pool } from "pg";
import { z } from "zod";
import { buildEventRegistry, event } from "../../src/event-store/event.js";
import { EventLog } from "../../src/event-store/event-log.js";
import { EventStore } from "../../src/event-store/event-store.js";
import { randomUUID } from "node:crypto";
import { CronTriggered, RunStarted, stelisEvents } from "../../src/stelisEvents.js";
import { BOT_SESSION_RUN_TYPE, WORKFLOW_STEP_RUN_TYPE } from "../../src/stelisRuns.js";
// Through the package export, not the source beside it: the dashboard imports
// the client that way, and two copies of it would be two React contexts.
import { StelisProvider } from "stelisjs/react";
import {
  createStelisServer,
  type StelisServer,
  type SessionReopens,
  type SessionTerminals,
} from "../../src/server/server.js";
import { WorkflowRouter } from "../../src/runs/workflow-router.js";
import { defineWorkflow, workflowOrigin, type WorkflowDef } from "../../src/runs/workflow.js";
import { cron } from "../../src/runs/cron.js";
import { RunLogStore } from "../../src/logs/run-log-store.js";
import type { SessionHealth } from "../../src/runs/terminal.js";
import { RunBoard } from "../../src/runs/run-board.js";
import { RunService } from "../../src/runs/run-service.js";
import { FetchEventSource } from "../../test/helpers/fetch-event-source.js";
import { click, mount, type, waitFor, type Mounted } from "../../test/helpers/react.js";
import { App } from "../src/App.tsx";

const connectionString =
  process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis";

const pool = new Pool({ connectionString });

const Rebased = event("Rebased", z.object({ branch: z.string(), onto: z.string() }));

const registry = buildEventRegistry({ ...stelisEvents, Rebased });

let schema: string;
let log: EventLog;
let runBoard: RunBoard;
let runService: RunService;
let sessions: StubSessions;
let reopens: StubReopens;
let workflowRouter: WorkflowRouter;
let runLogs: RunLogStore;
let server: StelisServer;
let base: string;
let counter = 0;
let mounted: Mounted | undefined;
let restoreEventSource: () => void;

beforeAll(() => {
  restoreEventSource = FetchEventSource.install();
  // The API is on a port of its own, which happy-dom's fetch refuses without the
  // CORS exchange a real browser would make on the dashboard's behalf.
  const happyDom = (
    globalThis as {
      happyDOM?: { settings: { fetch: { disableSameOriginPolicy: boolean } } };
    }
  ).happyDOM;
  if (happyDom !== undefined) happyDom.settings.fetch.disableSameOriginPolicy = true;
});

afterAll(async () => {
  restoreEventSource();
  await pool.end();
});

beforeEach(async () => {
  schema = `test_dashboard_${process.pid}_${counter++}`;
  await pool.query(`drop schema if exists "${schema}" cascade`);
  const store = new EventStore(pool, { schema });
  await store.ensureSchema();
  log = new EventLog({ store, registry });
  runBoard = new RunBoard({ log });
});

// A terminal host with one run, so the runs tab has a terminal to render.
class StubSessions implements SessionTerminals {
  #health: SessionHealth[] = [];

  hosting(runId: string): void {
    this.#health = [{ runId, runType: WORKFLOW_STEP_RUN_TYPE, status: "running" }];
  }
  finished(health: SessionHealth): void {
    this.#health = [health];
  }
  snapshot() {
    return this.#health;
  }
  has(name: string) {
    return this.#health.some((session) => session.runId === name);
  }
  scrollback() {
    return ["working…"];
  }
  subscribe() {
    return () => {};
  }
  input() {}
  resize() {}
}

// The reopen seam, recording what the dashboard asked to reopen.
class StubReopens implements SessionReopens {
  reopened: string[] = [];

  reopen(runId: string) {
    this.reopened.push(runId);
    return undefined;
  }
}

async function startStelis(workflows: WorkflowDef[] = []): Promise<void> {
  await runBoard.start();
  runService = new RunService({ log, runBoard });
  sessions = new StubSessions();
  reopens = new StubReopens();
  workflowRouter = new WorkflowRouter({
    log,
    workflows,
    executor: {
      async run() {
        throw new Error("Unexpected step");
      },
    },
  });
  await workflowRouter.start();
  runLogs = new RunLogStore(pool, { schema });
  await runLogs.ensureSchema();
  server = createStelisServer({
    log,
    events: registry,
    runService,
    sessions,
    reopens,
    workflowRouter,
    runLogs,
    heartbeatMs: 50,
  });
  base = `http://127.0.0.1:${await server.listen(0)}`;
}

afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  await workflowRouter.stop();
  runBoard.stop();
  await server.close();
  await pool.query(`drop schema if exists "${schema}" cascade`);
});

async function openDashboard(): Promise<Mounted> {
  mounted = await mount(
    <StelisProvider url={base} app="dashboard">
      <App />
    </StelisProvider>,
  );
  await waitFor(() => text(mounted!, "status") !== "catching up…");
  return mounted;
}

function find(node: Mounted, testId: string): HTMLElement | null {
  return node.container.querySelector(`[data-testid="${testId}"]`);
}

function text(node: Mounted, testId: string): string {
  return find(node, testId)?.textContent ?? "";
}

// What xterm has drawn inside a terminal, which is where its socket's output ends
// up. Read from the rows rather than from the element, whose text also carries the
// stylesheet xterm writes into it.
function rendered(node: Mounted, testId: string): string {
  return find(node, testId)?.querySelector(".xterm-rows")?.textContent ?? "";
}

async function show(node: Mounted, tab: string): Promise<void> {
  await click(find(node, `tab-${tab}`));
}

// The run a test works with, started the way its host would.
async function startRun(runType = WORKFLOW_STEP_RUN_TYPE): Promise<string> {
  const runId = randomUUID();
  const input =
    runType === WORKFLOW_STEP_RUN_TYPE
      ? { workflow: "rebase", command: "git rebase main" }
      : { bot: "helper", chatId: "chat-1", command: "claude" };
  await log.append(RunStarted.create({ runId, runType, input }), {
    origin: runType === WORKFLOW_STEP_RUN_TYPE ? workflowOrigin("rebase") : "bot:helper",
    runId,
  });
  await waitFor(() => runBoard.get(runId) !== undefined);
  return runId;
}

// The run's row, opened onto its card, where everything a human reads about a
// single run lives.
async function openRun(node: Mounted, runId: string): Promise<void> {
  await show(node, "runs");
  await waitFor(() => find(node, `run-row-${runId}`) !== null);
  await click(find(node, `run-row-${runId}`));
  await waitFor(() => find(node, `run-${runId}`) !== null);
}

test("the runs tab lists every run flat, and a row follows it to its outcome", async () => {
  await startStelis();
  const runId = await startRun();
  const node = await openDashboard();

  await show(node, "runs");
  await waitFor(() => find(node, `run-row-${runId}`) !== null);
  expect(text(node, `run-row-${runId}`)).toContain("running");
  expect(text(node, `run-row-${runId}`)).toContain(WORKFLOW_STEP_RUN_TYPE);
  await click(find(node, `run-row-${runId}`));
  await waitFor(() => find(node, `run-${runId}`) !== null);

  await runService.succeed(runId, { onto: "main" });
  await waitFor(() => text(node, `run-row-${runId}`).includes("succeeded"));
});

test("a run's row counts the events it appended and opens the log on them", async () => {
  await startStelis();
  const quiet = await startRun();
  const runId = await startRun();
  const { correlationId } = runBoard.get(runId)!;
  // What `emit` sends from a script the step spawned.
  const appended = await fetch(`${base}/api/events`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      type: "Rebased",
      payload: { branch: "feat", onto: "main" },
      origin: "script:rebase.ts",
      runId,
      correlationId,
    }),
  });
  const { id } = (await appended.json()) as { id: string };
  await runService.succeed(runId, { onto: "main" });

  const node = await openDashboard();
  await show(node, "runs");
  // The script's event, not the run's lifecycle or its outcome.
  await waitFor(() => text(node, `run-events-${runId}`) === "1");
  expect(find(node, `run-events-${quiet}`)).toBeNull();

  await click(find(node, `run-events-${runId}`));
  await waitFor(() => find(node, "event-log") !== null);
  expect((find(node, "event-filter") as HTMLInputElement).value).toBe(runId);
  await waitFor(() => find(node, `event-${id}`) !== null);

  // The run's own story around it: they share a correlation.
  await click(find(node, `event-${id}`));
  await waitFor(() => find(node, "correlated") !== null);
  expect(text(node, "correlated")).toContain("stelis.RunStarted");
  expect(text(node, "correlated")).toContain("stelis.RunSucceeded");
});

test("the workflows tab lists multiple triggers and the overlap policy before their first tick", async () => {
  await startStelis([
    defineWorkflow({
      name: "groom",
      trigger: [Rebased, cron("*/5 * * * *")],
      concurrency: { limit: 1, onOverlap: "restart" },
      async handler() {},
    }),
  ]);
  const node = await openDashboard();
  expect(find(node, "tab-schedules")).toBeNull();
  await show(node, "workflows");
  await waitFor(() => find(node, "workflow-groom") !== null);
  expect(text(node, "workflow-groom")).toContain("Rebased, cron(*/5 * * * *)");
  expect(text(node, "workflow-groom")).toContain("1 · restart");
  await log.append(
    CronTriggered.create({
      workflow: "groom",
      expression: "*/5 * * * *",
      scheduledAt: new Date().toISOString(),
    }),
    { origin: "stelis" },
  );
  await waitFor(() => workflowRouter.snapshot().some((instance) => instance.status === "done"));
  const instance = workflowRouter.snapshot()[0];
  await click(find(node, "workflow-groom"));
  await waitFor(() => node.container.textContent?.includes(instance.workflowId) === true);
  const button = Array.from(node.container.querySelectorAll("button")).find(
    (button) => button.textContent === instance.workflowId,
  )!;
  await click(button);
  await waitFor(() => find(node, "event-log") !== null);
  expect((find(node, "event-filter") as HTMLInputElement).value).toBe(instance.workflowId);
});

test("an expanded run row carries the run's terminal", async () => {
  await startStelis();
  const runId = await startRun();
  sessions.hosting(runId);
  const node = await openDashboard();

  await show(node, "runs");
  await waitFor(() => find(node, `run-row-${runId}`) !== null);
  await click(find(node, `run-row-${runId}`));

  // The snapshot is polled, so the terminal appears a beat after the row opens.
  await waitFor(() => find(node, `session-${runId}`) !== null);
  expect(text(node, `session-${runId}`)).toContain("running");
  expect(text(node, `session-${runId}`)).toContain("workflow step");
  // Through `SessionTerminal` from the package, connected to the real endpoint:
  // what the row shows is the run's own scrollback.
  await waitFor(() => rendered(node, `terminal-${runId}`).includes("working…"));
  // The terminal is right here, so there is nowhere else to send a reader.
  expect(find(node, "run-session")).toBeNull();
});

// The run is gone, dropped from the host or lost with a restart, and the
// row still has to be able to show what it wrote.
test("a run whose terminal is gone shows the log it recorded", async () => {
  await startStelis();
  const runId = await startRun();
  await runLogs.append(runId, ["\x1b[2m$ claude\x1b[0m\r\n", "rebased and pushed\r\n"]);
  const node = await openDashboard();

  await show(node, "runs");
  await waitFor(() => find(node, `run-row-${runId}`) !== null);
  await click(find(node, `run-row-${runId}`));

  // Text where the terminal would have been: no PTY, no terminal.
  await waitFor(() => find(node, `session-log-${runId}`) !== null);
  await waitFor(() => text(node, `log-text-${runId}`).includes("rebased and pushed"));
  expect(text(node, `log-text-${runId}`)).toBe("$ claude\nrebased and pushed\n");
  expect(find(node, `session-${runId}`)).toBeNull();
  expect(find(node, `terminal-${runId}`)).toBeNull();
});

// A workflow step's reopenability rides on its run's own flag, since every step
// shares one run type.
test("a finished run whose snapshot entry is reopenable offers reopen", async () => {
  await startStelis();
  const runId = await startRun();
  const node = await openDashboard();

  await runService.succeed(runId, { onto: "main" });
  sessions.finished({
    runId,
    runType: WORKFLOW_STEP_RUN_TYPE,
    status: "exited",
    exitCode: 0,
    reopenable: true,
  });
  await show(node, "runs");
  await waitFor(() => text(node, `run-row-${runId}`).includes("succeeded"));
  await click(find(node, `run-row-${runId}`));

  await waitFor(() => find(node, `reopen-${runId}`) !== null);
  await click(find(node, `reopen-${runId}`));
  await waitFor(() => reopens.reopened.length > 0);
  expect(reopens.reopened).toEqual([runId]);
});

test("the timeline drawer resumes a finished session and connects its terminal", async () => {
  await startStelis();
  const runId = await startRun();
  await runService.succeed(runId, { onto: "main" });
  sessions.finished({
    runId,
    runType: WORKFLOW_STEP_RUN_TYPE,
    status: "exited",
    reopenable: true,
  });
  const node = await openDashboard();
  await waitFor(() => find(node, `timeline-run-${runId}`) !== null);
  await click(find(node, `timeline-run-${runId}`));
  await waitFor(() => find(node, `reopen-${runId}`) !== null);
  expect(text(node, `reopen-${runId}`)).toBe("Reattach session");
  await click(find(node, `reopen-${runId}`));
  await waitFor(() => reopens.reopened.length === 1);
  expect(reopens.reopened).toEqual([runId]);
  sessions.hosting(runId);
  await waitFor(() => find(node, `terminal-${runId}`)?.className === "terminal");
  await waitFor(() => rendered(node, `terminal-${runId}`).includes("working…"));
  expect(
    find(node, `terminal-${runId}`)?.closest('[data-testid="timeline-drawer"]'),
  ).not.toBeNull();
});

// The tab exists because a run row cannot always show a log: a run pruned from
// memory has no terminal at all, and the log is still there.
test("the logs tab lists recorded logs, filters them by run id, and opens one", async () => {
  await startStelis();
  const runId = await startRun();
  await runLogs.append(runId, ["\x1b[2m$ claude\x1b[0m\r\n", "10%\r100%\r\ndone\r\n"]);
  await runLogs.append("some-other-run", ["not this one\r\n"]);
  const node = await openDashboard();

  await show(node, "logs");
  // Both logs, and the run's type off the fold, which has no run for the other log.
  await waitFor(() => find(node, `log-${runId}`) !== null);
  expect(text(node, "log-some-other-run")).toContain("no such run");
  expect(text(node, `log-${runId}`)).toContain(WORKFLOW_STEP_RUN_TYPE);

  // Filtering runs server-side, so what comes back is the narrowed list.
  await type(find(node, "log-filter"), runId.slice(-6));
  await waitFor(() => find(node, "log-some-other-run") === null);
  expect(find(node, `log-${runId}`)).not.toBeNull();

  // Text out of the table, not a terminal: the escape sequences are gone and the
  // spinner's overwrites resolved to what the line ended up saying.
  await click(find(node, `log-${runId}`));
  await waitFor(() => text(node, `log-text-${runId}`) !== "loading…");
  expect(text(node, `log-text-${runId}`)).toBe("$ claude\n100%\ndone\n");
  expect(find(node, `terminal-${runId}`)).toBeNull();
});

// The way in from the work itself: a step or bot session links to its log.
test("a bot session run links to its terminal and to the logs tab, filtered to it", async () => {
  await startStelis();
  const runId = await startRun(BOT_SESSION_RUN_TYPE);
  await runLogs.append(runId, ["rebased and pushed\r\n"]);
  sessions.finished({ runId, runType: BOT_SESSION_RUN_TYPE, status: "exited", exitCode: 0 });
  const node = await openDashboard();

  await show(node, "runs");
  await waitFor(() => find(node, `run-row-${runId}`) !== null);
  await click(find(node, `run-row-${runId}`));
  await waitFor(() => find(node, "run-logs") !== null);
  await waitFor(() => find(node, `session-${runId}`) !== null);
  expect(text(node, `session-${runId}`)).toContain("bot session");

  await click(find(node, "run-logs"));
  // On the logs tab, narrowed to the run that was open.
  await waitFor(() => find(node, "logs") !== null);
  expect((find(node, "log-filter") as HTMLInputElement).value).toBe(runId);
  await waitFor(() => find(node, `log-${runId}`) !== null);
});

test("a completed run shows its outcome, which the log carries with its lineage", async () => {
  await startStelis();
  const runId = await startRun();
  const node = await openDashboard();
  await openRun(node, runId);

  await runService.succeed(runId, { onto: "main" });

  await waitFor(() => text(node, `run-row-${runId}`).includes("succeeded"));
  expect(text(node, "outcome")).toContain("main");

  await show(node, "events");
  const outcome = [...node.container.querySelectorAll('tr[data-testid^="event-"]')].find((row) =>
    row.textContent?.includes("stelis.WorkflowStepSucceeded"),
  );
  expect(outcome, node.container.textContent ?? "").toBeDefined();

  await click(outcome!);
  const envelope = node.container.querySelector('[data-testid^="envelope-"]');
  expect(envelope?.textContent).toContain("stelis.WorkflowStepSucceeded");
  // The outcome's story: the start of the run is in the same correlation, and
  // the chain reaches back to the completion that caused it.
  expect(envelope?.querySelector('[data-testid="correlated"]')?.textContent).toContain(
    "stelis.RunStarted",
  );
  expect(envelope?.querySelector('[data-testid="causation"]')?.textContent).toContain(
    "stelis.RunSucceeded",
  );
});

test("run logs stay in the drawer and related links preserve the newest-first timeline", async () => {
  await startStelis();
  const runId = await startRun();
  const correlationId = runBoard.get(runId)!.correlationId;
  await runLogs.append(runId, ["before failure\r\n"]);
  await runService.fail(runId, { reason: "merge conflict" });
  await log.append(Rebased.create({ branch: "related branch", onto: "main" }), {
    origin: "test",
    correlationId,
  });
  const unrelated = await startRun();
  await runLogs.append(unrelated, ["unrelated output"]);
  const node = await openDashboard();
  const rows = () => [
    ...node.container.querySelectorAll(".timeline-table > tbody > tr[data-testid]"),
  ];
  const rowIds = () => rows().map((row) => row.getAttribute("data-testid"));
  await waitFor(() => find(node, `timeline-run-${runId}`) !== null);
  expect(rows()).toHaveLength(7);
  const times = rows().map((row) =>
    new Date(row.querySelector("time")!.getAttribute("datetime")!).getTime(),
  );
  expect(times).toEqual([...times].sort((a, b) => b - a));
  expect(node.container.querySelector('[data-testid^="timeline-output-"]')).toBeNull();
  expect(find(node, `timeline-log-${runId}`)).toBeNull();

  const row = find(node, `timeline-run-${runId}`)!;
  await click(row.querySelector(".timeline-open"));
  await waitFor(() => text(node, `timeline-log-${runId}`).includes("before failure"));
  expect(text(node, "timeline")).toContain("stelis.RunFailed");
  expect(text(node, "timeline")).toContain("merge conflict");
  const before = rowIds();
  await click(node.container.querySelector(".timeline-related-links summary"));
  const link = [
    ...node.container.querySelectorAll<HTMLAnchorElement>(".timeline-related-links a"),
  ].find((link) => link.textContent?.includes("Rebased"))!;
  await click(link);
  const targetId = link.getAttribute("href")!.slice(1);
  expect(
    node.container.querySelector(`[id="${targetId}"]`)?.classList.contains("timeline-highlighted"),
  ).toBe(true);
  expect(rowIds()).toEqual(before);
  expect(node.container.querySelector(".timeline-scope")).toBeNull();
  expect(find(node, `timeline-run-${unrelated}`)).not.toBeNull();
  expect(row.querySelector('[data-testid^="timeline-envelope-"]')).toBeNull();
  await click(node.container.querySelector(".timeline-navigation button"));

  await click(row);
  await runLogs.append(runId, ["late diagnostic"]);
  await waitFor(() => text(node, `timeline-log-${runId}`).includes("late diagnostic"));
  expect(rowIds()).toEqual(before);
  expect(find(node, "timeline-search")).toBeNull();
  expect(find(node, "timeline-failures")).toBeNull();
  expect(find(node, `timeline-run-${unrelated}`)).not.toBeNull();
});

test("earlier output loads inside a run and never adds timeline rows", async () => {
  await startStelis();
  const runId = await startRun();
  await runLogs.append(runId, [
    "earliest diagnostic\n",
    ...Array.from({ length: 200 }, (_, i) => `line ${i}\n`),
  ]);
  const node = await openDashboard();
  await waitFor(() => find(node, `timeline-run-${runId}`) !== null);
  await click(find(node, `timeline-run-${runId}`)!.querySelector(".timeline-open"));
  await waitFor(() => text(node, `timeline-log-${runId}`).includes("line 199"));
  expect(text(node, `timeline-log-${runId}`)).not.toContain("earliest diagnostic");
  await click(
    [...node.container.querySelectorAll("button")].find(
      (button) => button.textContent === "Load earlier log",
    )!,
  );
  await waitFor(() => text(node, `timeline-log-${runId}`).includes("earliest diagnostic"));
  expect(node.container.querySelectorAll(".timeline-table > tbody > tr[data-testid]")).toHaveLength(
    2,
  );
});
