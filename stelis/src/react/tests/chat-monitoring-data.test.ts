import { beforeEach, expect, test } from "vitest";
import type { Envelope } from "../../event-store/event.js";
import { BOT_SESSION_RUN_TYPE, WORKFLOW_STEP_RUN_TYPE } from "../../stelisRuns.js";
import {
  activitySource,
  activityTitle,
  createMonitoring,
  matchesFilter,
  type ActivityItem,
} from "../chat-monitoring-data.js";

let position = 0;
beforeEach(() => {
  position = 0;
});
function event(type: string, payload: unknown = {}, extra: Partial<Envelope> = {}): Envelope {
  position++;
  return {
    id: `e-${position}`,
    kind: "event",
    type,
    payload,
    correlationId: "story",
    origin: "server",
    timestamp: new Date(Date.UTC(2026, 9, 10, 12, 0, position)),
    position,
    streamId: "$all",
    ...extra,
  };
}

const summary = (item: ActivityItem) => [item.id, item.status, item.failure];

function feed(events: Envelope[]) {
  const fold = createMonitoring();
  for (const entry of events) fold.fold(entry);
  return fold.snapshot().items;
}

test("a run is one row from its start, carrying its outcome; its lifecycle events are not rows", () => {
  const items = feed([
    event(
      "stelis.RunStarted",
      {
        runId: "step-1",
        runType: WORKFLOW_STEP_RUN_TYPE,
        input: { workflow: "noteOnTick", command: "claude -p 'write a line'", cwd: "/work" },
      },
      { origin: "workflow:noteOnTick", workflowId: "w-1" },
    ),
    event("notes.LineWritten", { line: "hi" }, { runId: "step-1", origin: "workflow:noteOnTick" }),
    event("stelis.RunSucceeded", { runId: "step-1", data: { exitCode: 0 } }),
  ]);
  expect(items.map(summary)).toEqual([
    ["run-step-1", "succeeded", false],
    ["event-e-2", "recorded", false],
  ]);
  const run = items[0]!;
  expect(activityTitle(run)).toBe("noteOnTick");
  expect(run.session).toMatchObject({
    workflow: "noteOnTick",
    step: 1,
    command: "claude -p 'write a line'",
    cwd: "/work",
    reopenable: false,
  });
  expect(run.entry.timestamp).toEqual(new Date(Date.UTC(2026, 9, 10, 12, 0, 1)));
  expect(run.finishedAt).toEqual(new Date(Date.UTC(2026, 9, 10, 12, 0, 3)));
  expect(run.events!.slice(0, run.eventCount).map((entry) => entry.type)).toEqual([
    "stelis.RunStarted",
    "notes.LineWritten",
    "stelis.RunSucceeded",
  ]);
  expect(run.run?.data).toEqual({ exitCode: 0 });
});

test("steps are numbered per workflow instance and bot sessions name their bot", () => {
  const items = feed([
    event(
      "stelis.RunStarted",
      { runId: "a", runType: WORKFLOW_STEP_RUN_TYPE, input: {} },
      { origin: "workflow:tick", workflowId: "w-1" },
    ),
    event(
      "stelis.RunStarted",
      { runId: "b", runType: WORKFLOW_STEP_RUN_TYPE, input: {} },
      { origin: "workflow:tick", workflowId: "w-1" },
    ),
    event(
      "stelis.RunStarted",
      { runId: "c", runType: WORKFLOW_STEP_RUN_TYPE, input: {} },
      { origin: "workflow:tick", workflowId: "w-2" },
    ),
    event(
      "stelis.RunStarted",
      {
        runId: "s",
        runType: BOT_SESSION_RUN_TYPE,
        input: { bot: "notes", reopenTerminal: "claude" },
      },
      { origin: "bot:notes" },
    ),
  ]);
  expect(items.map(({ session }) => [session?.workflow, session?.step, session?.bot])).toEqual([
    ["tick", 1, undefined],
    ["tick", 2, undefined],
    ["tick", 1, undefined],
    [undefined, undefined, "notes"],
  ]);
  expect(activityTitle(items[3]!)).toBe("notes");
  expect(items[3]!.session?.reopenable).toBe(true);
});

test("a failed run and failure events are flagged; a run's own failure events flag the run, not their row", () => {
  const items = feed([
    event("stelis.RunStarted", { runId: "x", runType: WORKFLOW_STEP_RUN_TYPE, input: {} }),
    event("stelis.RunFailed", { runId: "x", data: { exitCode: 1 } }),
    event("stelis.RunStarted", { runId: "y", runType: WORKFLOW_STEP_RUN_TYPE, input: {} }),
    event("stelis.RunSucceeded", { runId: "y", data: {} }),
    event("stelis.RunCompletionRejected", { runId: "y", issues: [] }),
    event("stelis.CommandRejected", { commandId: "c", command: "Do", reason: "no" }),
    event("stelis.WorkflowFailed", { workflowId: "w", name: "tick", reason: "boom" }),
  ]);
  expect(items.map(summary)).toEqual([
    ["run-x", "failed", true],
    ["run-y", "succeeded", true],
    ["event-e-5", "recorded", false],
    ["event-e-6", "recorded", true],
    ["event-e-7", "recorded", true],
  ]);
  expect(items[1]!.finishedAt).toEqual(new Date(Date.UTC(2026, 9, 10, 12, 0, 4)));
  expect(items.filter((item) => matchesFilter(item, "failures"))).toHaveLength(4);
  expect(items.filter((item) => matchesFilter(item, "runs"))).toHaveLength(2);
  expect(items.filter((item) => matchesFilter(item, "events"))).toHaveLength(3);
});

test("one failed step is one failure, and the counts follow the rows", () => {
  const fold = createMonitoring();
  for (const entry of [
    event(
      "stelis.RunStarted",
      { runId: "x", runType: WORKFLOW_STEP_RUN_TYPE, input: {} },
      { workflowId: "w-1" },
    ),
    event("stelis.RunFailed", { runId: "x", data: { exitCode: 1 } }),
    event("stelis.WorkflowStepFailed", { exitCode: 1 }, { runId: "x", workflowId: "w-1" }),
    event("stelis.RunStarted", { runId: "y", runType: BOT_SESSION_RUN_TYPE, input: {} }),
  ])
    fold.fold(entry);
  const { items, counts, running } = fold.snapshot();
  expect(items.map(summary)).toEqual([
    ["run-x", "failed", true],
    ["event-e-3", "recorded", false],
    ["run-y", "running", false],
  ]);
  expect(counts).toEqual({ all: 3, runs: 2, events: 1, failures: 1 });
  expect(running).toBe(1);
});

test("steps count workflow steps only, numbered as the chat's terminals number them", () => {
  const items = feed([
    event(
      "stelis.RunStarted",
      { runId: "s", runType: BOT_SESSION_RUN_TYPE, input: { bot: "notes" } },
      { origin: "workflow:tick", workflowId: "w-1" },
    ),
    event(
      "stelis.RunStarted",
      { runId: "a", runType: WORKFLOW_STEP_RUN_TYPE, input: {} },
      { origin: "workflow:tick", workflowId: "w-1" },
    ),
  ]);
  expect(items.map((item) => [item.session?.step, activityTitle(item)])).toEqual([
    [undefined, "notes"],
    [1, "tick"],
  ]);
});

test("a row that changes is replaced, leaving earlier snapshots as they were", () => {
  const fold = createMonitoring();
  fold.fold(event("stelis.RunStarted", { runId: "x", runType: WORKFLOW_STEP_RUN_TYPE, input: {} }));
  const [before] = fold.snapshot().items;
  fold.fold(event("stelis.RunSucceeded", { runId: "x", data: {} }));
  const [after] = fold.snapshot().items;
  expect(after).not.toBe(before);
  expect([before!.status, before!.eventCount]).toEqual(["running", 1]);
  expect([after!.status, after!.eventCount]).toEqual(["succeeded", 2]);
});

test("commands are rows of their own and snapshots are fresh arrays over a shared feed", () => {
  const fold = createMonitoring();
  fold.fold(event("Tick", { n: 1 }, { origin: "ui:notes" }));
  const first = fold.snapshot().items;
  fold.fold(event("RequestTick", {}, { kind: "command", origin: "ui" }));
  const second = fold.snapshot().items;
  expect(first).toHaveLength(1);
  expect(second.map(summary)).toEqual([
    ["event-e-1", "recorded", false],
    ["command-e-2", "sent", false],
  ]);
  expect(second[1]!.kind).toBe("command");
});

test("sources split the origin into who and which; internal writers have none", () => {
  expect(activitySource("workflow:tick")).toEqual({ kind: "workflow", name: "tick" });
  expect(activitySource("bot:notes")).toEqual({ kind: "bot", name: "notes" });
  expect(activitySource("ui")).toEqual({ kind: "ui" });
  expect(activitySource("server")).toBeUndefined();
});
