// @vitest-environment happy-dom

// The dashboard against a real server: real tasks, real asks, a real long poll
// waiting on an answer. Everything the browser would do, minus the browser: the
// app is mounted here rather than loaded over Vite, which
// `dashboard-serving.integration.test.ts` covers.

import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "vitest";
import { Pool } from "pg";
import { z } from "zod";
import { buildEventRegistry, event } from "../../src/event-store/event.js";
import { EventLog } from "../../src/event-store/event-log.js";
import { EventStore } from "../../src/event-store/event-store.js";
import { stelisEvents } from "../../src/stelisEvents.js";
import {
  bindTasks,
  buildTaskRegistry,
  installRuntime,
  uninstallRuntime,
} from "../../src/tasks/runtime.js";
// Through the package export, not the source beside it: the dashboard imports
// the client that way, and two copies of it would be two React contexts.
import { StelisProvider } from "stelisjs/react";
import {
  createStelisServer,
  type CronSchedules,
  type StelisServer,
  type SessionReopens,
  type SessionTerminals,
} from "../../src/server/server.js";
import type { CronHealth } from "../../src/runs/cron-host.js";
import { TaskLogStore } from "../../src/logs/task-log-store.js";
import type { SessionHealth } from "../../src/runs/terminal.js";
import { TaskBoard } from "../../src/tasks/task-board.js";
import { TaskService } from "../../src/tasks/task-service.js";
import { task } from "../../src/tasks/task.js";
import { FetchEventSource } from "../../test/helpers/fetch-event-source.js";
import { click, mount, submit, type, waitFor, type Mounted } from "../../test/helpers/react.js";
import { App } from "../src/App.tsx";

const connectionString =
  process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis";

const pool = new Pool({ connectionString });

const Rebased = event("Rebased", z.object({ branch: z.string(), onto: z.string() }));
const RebaseFailed = event("RebaseFailed", z.object({ branch: z.string(), reason: z.string() }));

const rebase = task({
  input: z.object({ branch: z.string(), prompt: z.string() }),
  onSuccess: Rebased,
  onFail: RebaseFailed,
  prompt: ({ taskId, input }) =>
    `${input.prompt}\n\nUse MCP with taskId ${taskId}: finish with stelis_success and data {"onto": "…"}.`,
});

// Wording the browser can only learn from the server.
const groom = task({
  input: z.object({ branch: z.string() }),
  onSuccess: Rebased,
  onFail: RebaseFailed,
  prompt: ({ input }) => `Groom ${input.branch} the project's way.`,
});

const registry = buildEventRegistry({ ...stelisEvents, Rebased, RebaseFailed });
const taskRegistry = buildTaskRegistry({ rebase, groom });
const tasks = bindTasks({ rebase, groom }, { origin: "test" });

let schema: string;
let log: EventLog;
let taskBoard: TaskBoard;
let taskService: TaskService;
let sessions: StubSessions;
let reopens: StubReopens;
let crons: StubCrons;
let taskLogs: TaskLogStore;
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
  taskBoard = new TaskBoard({ log });
  installRuntime({ log, registry: taskRegistry });
});

// A terminal host with one run, so the tasks tab has a terminal to render.
class StubSessions implements SessionTerminals {
  #health: SessionHealth[] = [];

  hosting(taskId: string): void {
    this.#health = [{ taskId, taskType: "rebase", status: "running" }];
  }
  finished(health: SessionHealth): void {
    this.#health = [health];
  }
  snapshot() {
    return this.#health;
  }
  has(name: string) {
    return this.#health.some((session) => session.taskId === name);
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

  reopen(taskId: string) {
    this.reopened.push(taskId);
    return undefined;
  }
}

// A cron host with whatever schedules a test declares, recording what is run.
class StubCrons implements CronSchedules {
  entries: CronHealth[] = [];
  triggered: string[] = [];

  schedules() {
    return this.entries;
  }
  async trigger(taskType: string) {
    this.triggered.push(taskType);
  }
}

async function startStelis(): Promise<void> {
  await taskBoard.start();
  taskService = new TaskService({ log, taskBoard, taskRegistry });
  sessions = new StubSessions();
  reopens = new StubReopens();
  crons = new StubCrons();
  taskLogs = new TaskLogStore(pool, { schema });
  await taskLogs.ensureSchema();
  server = createStelisServer({
    log,
    events: registry,
    taskService,
    sessions,
    reopens,
    crons,
    taskLogs,
    taskTypes: ["rebase", "groom"],
    heartbeatMs: 50,
  });
  base = `http://127.0.0.1:${await server.listen(0)}`;
}

afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
  uninstallRuntime();
  taskBoard.stop();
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

// The task a test works with, dispatched the way a handler's would.
async function dispatchRebase(): Promise<string> {
  const { taskId } = (await tasks.rebase({
    branch: "feat",
    prompt: "Rebase the branch onto main.",
  })) as { taskId: string };
  await waitFor(() => taskBoard.get(taskId) !== undefined);
  return taskId;
}

// The task's run row, opened onto its card, where everything a human reads
// about a single run lives.
async function openTask(node: Mounted, taskId: string): Promise<void> {
  await show(node, "runs");
  await waitFor(() => find(node, `run-row-${taskId}`) !== null);
  await click(find(node, `run-row-${taskId}`));
  await waitFor(() => find(node, `task-${taskId}`) !== null);
  // A pending row fetches its prompt as it opens.
  await waitFor(() => text(node, "prompt") !== "loading…");
}

test("a pending task shows the prompt an agent gets and the command that takes it", async () => {
  await startStelis();
  const taskId = await dispatchRebase();

  const node = await openDashboard();
  await openTask(node, taskId);

  expect(text(node, "command")).toBe(`stelis claim ${taskId}`);
  expect(text(node, "prompt")).toContain("Rebase the branch onto main.");
  expect(text(node, "prompt")).toContain(`Use MCP with taskId ${taskId}`);
});

test("a task shows the prompt its own definition writes", async () => {
  await startStelis();
  const { taskId } = (await tasks.groom({ branch: "feat" })) as { taskId: string };
  await waitFor(() => taskBoard.get(taskId) !== undefined);

  const node = await openDashboard();
  await openTask(node, taskId);

  expect(text(node, "prompt")).toBe("Groom feat the project's way.");
});

test("the runs tab lists every run flat, and a row opens into the claim", async () => {
  await startStelis();
  const taskId = await dispatchRebase();
  const node = await openDashboard();

  await show(node, "runs");
  await waitFor(() => find(node, `run-row-${taskId}`) !== null);
  expect(text(node, `run-row-${taskId}`)).toContain("pending");
  expect(text(node, `run-row-${taskId}`)).toContain("rebase");
  await click(find(node, `run-row-${taskId}`));
  await waitFor(() => text(node, "prompt") !== "loading…");

  // A claim from a worker stelis does not host, as `stelis claim` sends it with
  // STELIS_CLAIM_ORIGIN set: the origin is whatever the supervisor named itself.
  await fetch(`${base}/api/tasks/claim`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ taskId, origin: "worker-loop" }),
  });

  await waitFor(() => text(node, `run-row-${taskId}`).includes("running"));
  expect(text(node, "claimed-by")).toContain("worker-loop");

  await taskService.succeed(taskId, { onto: "main" });
  await waitFor(() => text(node, `run-row-${taskId}`).includes("succeeded"));
});

test("a run's row counts the events it appended and opens the log on them", async () => {
  await startStelis();
  const quiet = await dispatchRebase();
  const taskId = await dispatchRebase();
  const { correlationId } = taskBoard.get(taskId)!;
  await fetch(`${base}/api/tasks/claim`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ taskId, origin: `step:${taskId}` }),
  });
  // What `emit` sends from a script the step spawned.
  const appended = await fetch(`${base}/api/events`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      type: "Rebased",
      payload: { branch: "feat", onto: "main" },
      origin: "script:rebase.ts",
      taskId,
      correlationId,
    }),
  });
  const { id } = (await appended.json()) as { id: string };
  await taskService.succeed(taskId, { onto: "main" });

  const node = await openDashboard();
  await show(node, "runs");
  // The script's event and the `onSuccess` fact, not the run's lifecycle.
  await waitFor(() => text(node, `run-events-${taskId}`) === "2");
  expect(find(node, `run-events-${quiet}`)).toBeNull();

  await click(find(node, `run-events-${taskId}`));
  await waitFor(() => find(node, "event-log") !== null);
  expect((find(node, "event-filter") as HTMLInputElement).value).toBe(taskId);
  await waitFor(() => find(node, `event-${id}`) !== null);

  // The run's own story around it: they share a correlation.
  await click(find(node, `event-${id}`));
  await waitFor(() => find(node, "correlated") !== null);
  expect(text(node, "correlated")).toContain("stelis.TaskDispatched");
  expect(text(node, "correlated")).toContain("stelis.TaskClaimed");
  expect(text(node, "correlated")).toContain("stelis.TaskSucceeded");
});

test("the tasks tab counts each declared task's runs and links into them", async () => {
  await startStelis();
  const claimed = await dispatchRebase();
  await dispatchRebase();
  await fetch(`${base}/api/tasks/claim`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ taskId: claimed, origin: "worker-loop" }),
  });
  const node = await openDashboard();

  await show(node, "tasks");
  // One row per declared task, its runs counted by status.
  await waitFor(() => text(node, "task-runs-rebase") === "2");
  await waitFor(() => text(node, "task-queued-rebase") === "1");
  expect(text(node, "task-running-rebase")).toBe("1");
  // Declared but never dispatched: listed all the same, at zero.
  expect(text(node, "task-runs-groom")).toBe("0");
  expect(text(node, "task-queued-groom")).toBe("0");

  // The count is the way in: the runs tab, narrowed to the task.
  await click(find(node, "task-runs-rebase"));
  await waitFor(() => find(node, "runs") !== null);
  expect((find(node, "run-filter") as HTMLInputElement).value).toBe("rebase");
  expect(find(node, `run-row-${claimed}`)).not.toBeNull();
});

test("the schedules tab lists cron entries and links into their runs", async () => {
  await startStelis();
  crons.entries = [
    {
      taskType: "groom",
      cron: "*/5 * * * *",
      script: "scripts/groom.ts",
      nextAt: Date.now() + 90_000,
    },
  ];
  const node = await openDashboard();

  await show(node, "schedules");
  await waitFor(() => find(node, "cron-groom") !== null);
  expect(text(node, "cron-groom")).toContain("*/5 * * * *");
  expect(text(node, "cron-groom")).toContain("scripts/groom.ts");
  expect(text(node, "cron-next-groom")).toMatch(/^in \d/);
  expect(text(node, "cron-runs-groom")).toBe("0");

  // The count is the way into the runs tab, narrowed to the schedule's type.
  await click(find(node, "cron-runs-groom"));
  await waitFor(() => find(node, "runs") !== null);
  expect((find(node, "run-filter") as HTMLInputElement).value).toBe("groom");
});

test("a task row opens into its details, and a scheduled type runs from there", async () => {
  await startStelis();
  crons.entries = [
    {
      taskType: "groom",
      cron: "*/5 * * * *",
      script: "scripts/groom.ts",
      nextAt: Date.now() + 90_000,
    },
  ];
  await dispatchRebase();
  const node = await openDashboard();

  await show(node, "tasks");
  // A plain type's details: its latest run.
  await waitFor(() => text(node, "task-runs-rebase") === "1");
  await click(find(node, "task-type-rebase"));
  await waitFor(() => find(node, "task-details-rebase") !== null);
  expect(text(node, "task-details-rebase")).toContain("latest run");
  expect(text(node, "task-details-rebase")).toContain("pending");
  expect(find(node, "task-cron-rebase")).toBeNull();

  // A scheduled type's details carry the schedule and run it on demand.
  await click(find(node, "task-type-groom"));
  await waitFor(() => find(node, "task-cron-groom") !== null);
  expect(text(node, "task-details-groom")).toContain("Never dispatched");
  expect(text(node, "task-cron-groom")).toContain("*/5 * * * *");
  expect(text(node, "task-cron-groom")).toMatch(/next in \d/);
  await click(find(node, "cron-run-groom"));
  await waitFor(() => crons.triggered.length > 0);
  expect(crons.triggered).toEqual(["groom"]);
});

test("an expanded task row carries the terminal of the run working it", async () => {
  await startStelis();
  const taskId = await dispatchRebase();
  sessions.hosting(taskId);
  const node = await openDashboard();

  await fetch(`${base}/api/tasks/claim`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ taskId, origin: `step:${taskId}` }),
  });
  await show(node, "runs");
  await waitFor(() => find(node, `run-row-${taskId}`) !== null);
  await click(find(node, `run-row-${taskId}`));

  // The snapshot is polled, so the terminal appears a beat after the row opens.
  await waitFor(() => find(node, `session-${taskId}`) !== null);
  expect(text(node, `session-${taskId}`)).toContain("running");
  expect(text(node, "claimed-by")).toContain(`step:${taskId}`);
  // Through `SessionTerminal` from the package, connected to the real endpoint:
  // what the row shows is the run's own scrollback.
  await waitFor(() => rendered(node, `terminal-${taskId}`).includes("working…"));
  // The terminal is right here, so there is nowhere else to send a reader.
  expect(find(node, "task-session")).toBeNull();
});

// The run is gone, dropped from the host or lost with a restart, and the
// row still has to be able to show what it wrote.
test("a task whose run is gone shows the log it recorded", async () => {
  await startStelis();
  const taskId = await dispatchRebase();
  await taskLogs.append(taskId, ["\x1b[2m$ claude\x1b[0m\r\n", "rebased and pushed\r\n"]);
  const node = await openDashboard();

  await fetch(`${base}/api/tasks/claim`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ taskId, origin: `step:${taskId}` }),
  });
  await show(node, "runs");
  await waitFor(() => find(node, `run-row-${taskId}`) !== null);
  await click(find(node, `run-row-${taskId}`));

  // Text where the terminal would have been: no PTY, no terminal.
  await waitFor(() => find(node, `session-log-${taskId}`) !== null);
  await waitFor(() => text(node, `log-text-${taskId}`).includes("rebased and pushed"));
  expect(text(node, `log-text-${taskId}`)).toBe("$ claude\nrebased and pushed\n");
  expect(find(node, `session-${taskId}`)).toBeNull();
  expect(find(node, `terminal-${taskId}`)).toBeNull();
});

// A workflow step's reopenability rides on its run's own flag, not on the
// snapshot's per-type list: every step shares one task type, and its claim is a
// `step:` origin the per-type gate does not cover.
test("a finished run whose snapshot entry is reopenable offers reopen", async () => {
  await startStelis();
  const taskId = await dispatchRebase();
  const node = await openDashboard();

  await fetch(`${base}/api/tasks/claim`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ taskId, origin: `step:${taskId}` }),
  });
  await taskService.succeed(taskId, { onto: "main" });
  sessions.finished({
    taskId,
    taskType: "rebase",
    status: "exited",
    exitCode: 0,
    reopenable: true,
  });
  await show(node, "runs");
  await waitFor(() => text(node, `run-row-${taskId}`).includes("succeeded"));
  await click(find(node, `run-row-${taskId}`));

  await waitFor(() => find(node, `reopen-${taskId}`) !== null);
  await click(find(node, `reopen-${taskId}`));
  await waitFor(() => reopens.reopened.length > 0);
  expect(reopens.reopened).toEqual([taskId]);
});

test("the timeline drawer resumes a finished session and connects its terminal", async () => {
  await startStelis();
  const taskId = await dispatchRebase();
  await taskService.succeed(taskId, { onto: "main" });
  sessions.finished({ taskId, taskType: "rebase", status: "exited", reopenable: true });
  const node = await openDashboard();
  await waitFor(() => find(node, `timeline-task-${taskId}`) !== null);
  await click(find(node, `timeline-task-${taskId}`));
  await waitFor(() => find(node, `reopen-${taskId}`) !== null);
  expect(text(node, `reopen-${taskId}`)).toBe("Reattach session");
  await click(find(node, `reopen-${taskId}`));
  await waitFor(() => reopens.reopened.length === 1);
  expect(reopens.reopened).toEqual([taskId]);
  sessions.hosting(taskId);
  await waitFor(() => find(node, `terminal-${taskId}`)?.className === "terminal");
  await waitFor(() => rendered(node, `terminal-${taskId}`).includes("working…"));
  expect(
    find(node, `terminal-${taskId}`)?.closest('[data-testid="timeline-drawer"]'),
  ).not.toBeNull();
});

// The tab exists because a task row cannot always show a log: a run pruned
// from memory leaves the task with no terminal at all, and the log is still
// there.
test("the logs tab lists recorded logs, filters them by task id, and opens one", async () => {
  await startStelis();
  const taskId = await dispatchRebase();
  await taskLogs.append(taskId, ["\x1b[2m$ claude\x1b[0m\r\n", "10%\r100%\r\ndone\r\n"]);
  await taskLogs.append("some-other-task", ["not this one\r\n"]);
  const node = await openDashboard();

  await show(node, "logs");
  // Both logs, and the task's type off the fold, which the other log has no task for.
  await waitFor(() => find(node, `log-${taskId}`) !== null);
  expect(text(node, "log-some-other-task")).toContain("no such task");
  expect(text(node, `log-${taskId}`)).toContain("rebase");

  // Filtering runs server-side, so what comes back is the narrowed list.
  await type(find(node, "log-filter"), taskId.slice(-6));
  await waitFor(() => find(node, "log-some-other-task") === null);
  expect(find(node, `log-${taskId}`)).not.toBeNull();

  // Text out of the table, not a terminal: the escape sequences are gone and the
  // spinner's overwrites resolved to what the line ended up saying.
  await click(find(node, `log-${taskId}`));
  await waitFor(() => text(node, `log-text-${taskId}`) !== "loading…");
  expect(text(node, `log-text-${taskId}`)).toBe("$ claude\n100%\ndone\n");
  expect(find(node, `terminal-${taskId}`)).toBeNull();
});

// The way in from the work itself: a task worked by a step links to its log.
test("a task claimed by a step links to the logs tab, filtered to it", async () => {
  await startStelis();
  const taskId = await dispatchRebase();
  await taskLogs.append(taskId, ["rebased and pushed\r\n"]);
  const node = await openDashboard();

  await fetch(`${base}/api/tasks/claim`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ taskId, origin: `step:${taskId}` }),
  });
  await show(node, "runs");
  await waitFor(() => find(node, `run-row-${taskId}`) !== null);
  await click(find(node, `run-row-${taskId}`));
  await waitFor(() => find(node, "task-logs") !== null);

  await click(find(node, "task-logs"));
  // On the logs tab, narrowed to the task that was open.
  await waitFor(() => find(node, "logs") !== null);
  expect((find(node, "log-filter") as HTMLInputElement).value).toBe(taskId);
  await waitFor(() => find(node, `log-${taskId}`) !== null);
});

test("two questions arrive as one form, and answering it releases the waiting ask", async () => {
  await startStelis();
  const taskId = await dispatchRebase();
  const node = await openDashboard();
  await openTask(node, taskId);

  // What `stelis_ask` with two questions sends: one ask carrying both.
  const asked = await fetch(`${base}/api/tasks/${taskId}/ask`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      questions: { base: "Which base branch?", force: "May I force push?" },
    }),
  });
  const { askId } = (await asked.json()) as { askId: string };

  // The agent is now blocked on its ask, while it calls `stelis_wait`.
  const waiting = fetch(`${base}/api/tasks/${askId}/wait`).then(
    (response) => response.json() as Promise<{ status: string; data: Record<string, unknown> }>,
  );

  // The task says it is waiting on a human without a task status for it.
  await waitFor(() => find(node, "waiting-flag") !== null);

  await show(node, "questions");
  await waitFor(() => find(node, `ask-${askId}`) !== null);
  const forms = node.container.querySelectorAll('[data-testid="ask-form"]');
  expect(forms).toHaveLength(1);
  expect(forms[0]!.querySelectorAll("input")).toHaveLength(2);
  // The background a human needs is derived, not restated by the asker.
  expect(text(node, "ask-background")).toContain(taskId);
  await waitFor(() => text(node, "ask-parent-prompt").includes("Rebase the branch onto main."));

  await type(find(node, "answer-base"), "main");
  await type(find(node, "answer-force"), "no");
  await submit(forms[0]!);

  expect(await waiting).toMatchObject({
    status: "succeeded",
    data: { answers: { base: "main", force: "no" } },
  });

  // And the flag clears, because the ask is no longer open.
  await openTask(node, taskId);
  await waitFor(() => find(node, "waiting-flag") === null);
});

test("a completed task shows its outcome, which the log carries with its lineage", async () => {
  await startStelis();
  const taskId = await dispatchRebase();
  const node = await openDashboard();
  await openTask(node, taskId);

  await taskService.succeed(taskId, { onto: "main" });

  await waitFor(() => text(node, `run-row-${taskId}`).includes("succeeded"));
  expect(text(node, "outcome")).toContain("main");

  await show(node, "events");
  const outcome = [...node.container.querySelectorAll('tr[data-testid^="event-"]')].find((row) =>
    row.textContent?.includes("Rebased"),
  );
  expect(outcome, node.container.textContent ?? "").toBeDefined();

  await click(outcome!);
  const envelope = node.container.querySelector('[data-testid^="envelope-"]');
  expect(envelope?.textContent).toContain("Rebased");
  // The outcome's story: the dispatch that started the task is in the same
  // correlation, and the chain reaches back to the completion that caused it.
  expect(envelope?.querySelector('[data-testid="correlated"]')?.textContent).toContain(
    "stelis.TaskDispatched",
  );
  expect(envelope?.querySelector('[data-testid="causation"]')?.textContent).toContain(
    "stelis.TaskSucceeded",
  );
});

test("run logs stay in the drawer and related links preserve the newest-first timeline", async () => {
  await startStelis();
  const taskId = await dispatchRebase();
  const correlationId = taskBoard.get(taskId)!.correlationId;
  await taskLogs.append(taskId, ["before failure\r\n"]);
  await taskService.fail(taskId, { reason: "merge conflict" });
  await log.append(Rebased.create({ branch: "related branch", onto: "main" }), {
    origin: "test",
    correlationId,
  });
  const unrelated = await dispatchRebase();
  await taskLogs.append(unrelated, ["unrelated output"]);
  const node = await openDashboard();
  const rows = () => [
    ...node.container.querySelectorAll(".timeline-table > tbody > tr[data-testid]"),
  ];
  const rowIds = () => rows().map((row) => row.getAttribute("data-testid"));
  await waitFor(() => find(node, `timeline-task-${taskId}`) !== null);
  expect(rows()).toHaveLength(7);
  const times = rows().map((row) =>
    new Date(row.querySelector("time")!.getAttribute("datetime")!).getTime(),
  );
  expect(times).toEqual([...times].sort((a, b) => b - a));
  expect(node.container.querySelector('[data-testid^="timeline-output-"]')).toBeNull();
  expect(find(node, `timeline-log-${taskId}`)).toBeNull();

  const row = find(node, `timeline-task-${taskId}`)!;
  await click(row.querySelector(".timeline-open"));
  await waitFor(() => text(node, `timeline-log-${taskId}`).includes("before failure"));
  expect(text(node, "timeline")).toContain("stelis.TaskFailed");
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
  expect(find(node, `timeline-task-${unrelated}`)).not.toBeNull();
  expect(row.querySelector('[data-testid^="timeline-envelope-"]')).toBeNull();
  await click(node.container.querySelector(".timeline-navigation button"));

  await click(row);
  await taskLogs.append(taskId, ["late diagnostic"]);
  await waitFor(() => text(node, `timeline-log-${taskId}`).includes("late diagnostic"));
  expect(rowIds()).toEqual(before);
  expect(find(node, "timeline-search")).toBeNull();
  expect(find(node, "timeline-failures")).toBeNull();
  expect(find(node, `timeline-task-${unrelated}`)).not.toBeNull();
});

test("earlier output loads inside a run and never adds timeline rows", async () => {
  await startStelis();
  const taskId = await dispatchRebase();
  await taskLogs.append(taskId, [
    "earliest diagnostic\n",
    ...Array.from({ length: 200 }, (_, i) => `line ${i}\n`),
  ]);
  const node = await openDashboard();
  await waitFor(() => find(node, `timeline-task-${taskId}`) !== null);
  await click(find(node, `timeline-task-${taskId}`)!.querySelector(".timeline-open"));
  await waitFor(() => text(node, `timeline-log-${taskId}`).includes("line 199"));
  expect(text(node, `timeline-log-${taskId}`)).not.toContain("earliest diagnostic");
  await click(
    [...node.container.querySelectorAll("button")].find(
      (button) => button.textContent === "Load earlier log",
    )!,
  );
  await waitFor(() => text(node, `timeline-log-${taskId}`).includes("earliest diagnostic"));
  expect(node.container.querySelectorAll(".timeline-table > tbody > tr[data-testid]")).toHaveLength(
    2,
  );
});
