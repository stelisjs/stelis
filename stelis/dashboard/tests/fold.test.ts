// The dashboard's projection, as the pure function it is: no server, no React.

import { beforeEach, expect, test } from "vitest";
import {
  TaskClaimed,
  TaskDispatched,
  TaskSucceeded,
  type Envelope,
  type PendingEvent,
} from "stelisjs/react";
import {
  eventCountsByTask,
  emptyDashboard,
  foldDashboard,
  lineageOf,
  runCountsByType,
  type DashboardState,
} from "../src/fold.ts";

let position = 0;

beforeEach(() => {
  position = 0;
});

function enveloped(pending: PendingEvent, overrides: Partial<Envelope> = {}): Envelope {
  position += 1;
  return {
    id: `e-${position}`,
    type: pending.type,
    payload: pending.payload,
    correlationId: "corr-1",
    origin: "test",
    timestamp: new Date(position * 1000),
    position,
    streamId: "$all",
    ...overrides,
  };
}

function fold(events: readonly Envelope[]): DashboardState {
  return events.reduce(foldDashboard, emptyDashboard);
}

const dispatch = (taskId: string, taskType = "rebase", input: Record<string, unknown> = {}) =>
  enveloped(TaskDispatched.create({ taskId, taskType, input }));

test("folds the task board and keeps every event in log order", () => {
  const state = fold([
    dispatch("t1", "rebase", { branch: "feat" }),
    enveloped(TaskClaimed.create({ taskId: "t1" })),
  ]);

  expect(state.tasks.get("t1")?.status).toBe("running");
  expect(state.events.map((event) => event.position)).toEqual([1, 2]);
});

test("counts a task's runs by where they stand", () => {
  const state = fold([
    dispatch("t1"),
    dispatch("t2"),
    dispatch("t3"),
    dispatch("g1", "groom"),
    enveloped(TaskClaimed.create({ taskId: "t2" })),
    enveloped(TaskSucceeded.create({ taskId: "t3", data: {} })),
  ]);

  const counts = runCountsByType(state);
  // A succeeded run still counts toward the total; queued means still pending.
  expect(counts.get("rebase")).toEqual({ total: 3, queued: 1, running: 1 });
  expect(counts.get("groom")).toEqual({ total: 1, queued: 1, running: 0 });
});

test("counts what a run appended, leaving its own lifecycle out", () => {
  const state = fold([
    dispatch("t1"),
    dispatch("t2"),
    enveloped(TaskClaimed.create({ taskId: "t1" }), { taskId: "t1" }),
    enveloped({ type: "Rebased", payload: {} }, { taskId: "t1" }),
    enveloped({ type: "Rebased", payload: {} }, { taskId: "t1" }),
    enveloped(TaskSucceeded.create({ taskId: "t1", data: {} }), { taskId: "t1" }),
    // A script nothing spawned.
    enveloped({ type: "Rebased", payload: {} }),
  ]);

  const counts = eventCountsByTask(state);
  expect(counts.get("t1")).toBe(2);
  expect(counts.has("t2")).toBe(false);
});

test("lineage walks the causation chain and groups the correlation", () => {
  const trigger = enveloped(TaskDispatched.create({ taskId: "t1", taskType: "rebase", input: {} }));
  const claimed = enveloped(TaskClaimed.create({ taskId: "t1" }), { causationId: trigger.id });
  const done = enveloped(TaskSucceeded.create({ taskId: "t1", data: {} }), {
    causationId: claimed.id,
  });
  const unrelated = enveloped(TaskDispatched.create({ taskId: "t2", taskType: "x", input: {} }), {
    correlationId: "corr-2",
  });

  const lineage = lineageOf(fold([trigger, claimed, done, unrelated]), done);

  expect(lineage.causation.map((event) => event.id)).toEqual([trigger.id, claimed.id, done.id]);
  expect(lineage.correlated.map((event) => event.id)).toEqual([trigger.id, claimed.id, done.id]);
});
