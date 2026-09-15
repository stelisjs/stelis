import { expect, test } from "vitest";
import type { Envelope } from "stelisjs/react";
import { emptyDashboard, foldDashboard } from "../src/fold.ts";
import {
  entrySummary,
  eventTaskId,
  relatedEntries,
  timelineEntries,
} from "../src/timeline-data.ts";

const event = (id: string, time: number, overrides: Partial<Envelope> = {}): Envelope => ({
  id,
  type: "Changed",
  payload: {},
  timestamp: new Date(time),
  position: Number(id),
  correlationId: "corr-1",
  origin: "test",
  streamId: "$all",
  ...overrides,
});
const dispatch = (id: string, time: number, taskId: string) =>
  event(id, time, {
    type: "stelis.TaskDispatched",
    payload: { taskId, taskType: "rebase", input: {} },
  });

test("every event appears once while lifecycle events stay attached to their run", () => {
  const events = [
    dispatch("1", 1000, "run"),
    event("2", 3000, {
      type: "stelis.TaskFailed",
      taskId: "run",
      payload: { taskId: "run", data: { reason: "conflict" } },
    }),
  ];
  const state = events.reduce(foldDashboard, emptyDashboard);
  const rows = timelineEntries(state);
  const row = rows.find((entry) => entry.kind === "task")!;
  expect(rows).toHaveLength(3);
  expect(row.id).toBe("task-run");
  expect(row.timestamp).toEqual(new Date(1000));
  expect(row.lastAt).toEqual(new Date(3000));
  expect(row.events.map((item) => item.id)).toEqual(["1", "2"]);
  expect(row.failure).toBe(true);
  expect(row.task?.status).toBe("failed");
});

test("a child's lifecycle attaches to the child, not the task that dispatched it", () => {
  const child = { ...dispatch("1", 1000, "run"), taskId: "parent" };
  const state = foldDashboard(emptyDashboard, child);
  const row = timelineEntries(state).find((entry) => entry.kind === "task")!;
  expect(eventTaskId(child)).toBe("run");
  expect(row.taskId).toBe("run");
});

test("commands stay visible and their related runs can be read without replacing the list", () => {
  const events = [
    event("1", 1000, { kind: "command", taskId: "sender" }),
    dispatch("2", 2000, "run"),
    event("3", 3000, { correlationId: "other" }),
  ];
  const rows = timelineEntries(events.reduce(foldDashboard, emptyDashboard));
  expect(rows.map((row) => row.id)).toEqual(["event-3", "event-2", "task-run", "event-1"]);
  expect(
    relatedEntries(
      rows,
      rows.find((row) => row.id === "event-1")!,
    ).map((row) => row.id),
  ).toEqual(["event-2", "task-run"]);
  expect(
    relatedEntries(
      rows,
      rows.find((row) => row.id === "event-3")!,
    ),
  ).toEqual([]);
  expect(rows).toHaveLength(4);
});

test("events with the same timestamp are ordered by newest position first", () => {
  const state = [event("1", 1000), event("2", 1000), event("3", 1000)].reduce(
    foldDashboard,
    emptyDashboard,
  );
  expect(timelineEntries(state).map((row) => row.id)).toEqual(["event-3", "event-2", "event-1"]);
});

test("a workflow run names the executed command and links its exact trigger and completion", () => {
  const trigger = event("1", 1000, { kind: "command", type: "SummarizeNotes" });
  const sibling = event("2", 1100, { type: "UnrelatedSibling" });
  const started = event("3", 1200, {
    type: "stelis.TaskDispatched",
    causationId: "1",
    origin: "workflow:summarizeNotes",
    payload: {
      taskId: "run",
      taskType: "stelis.workflow.step",
      input: { workflow: "summarizeNotes", command: "node scripts/summarize.ts" },
    },
  });
  const finished = event("4", 2000, {
    type: "stelis.TaskSucceeded",
    taskId: "run",
    payload: { taskId: "run", data: {} },
  });
  const state = [trigger, sibling, started, finished].reduce(foldDashboard, emptyDashboard);
  const row = timelineEntries(state).find((entry) => entry.kind === "task")!;
  expect(entrySummary(row)).toBe('Run "node scripts/summarize.ts" succeeded');
  expect(row.workflowName).toBe("summarizeNotes");
  expect(row.trigger).toBe(trigger);
  expect(row.completedAt).toEqual(new Date(2000));
  expect(row.lastAt).toEqual(new Date(2000));
});

test("a shared correlation never invents a trigger when causation is absent or missing", () => {
  const command = event("1", 1000, { kind: "command" });
  const started = dispatch("2", 2000, "run");
  const state = [command, started].reduce(foldDashboard, emptyDashboard);
  expect(timelineEntries(state).find((row) => row.kind === "task")!.trigger).toBeUndefined();
  const missingState = [command, { ...started, causationId: "missing" }].reduce(
    foldDashboard,
    emptyDashboard,
  );
  const row = timelineEntries(missingState).find((entry) => entry.kind === "task")!;
  expect(row.trigger).toBeUndefined();
  expect(row.triggerId).toBe("missing");
});
