// The dashboard's projection, as the pure function it is: no server, no React.

import { beforeEach, expect, test } from "vitest";
import {
  ASK_TASK_TYPE,
  TaskClaimed,
  TaskDispatched,
  TaskFailed,
  TaskSucceeded,
  type Envelope,
  type PendingEvent,
} from "event-stelis/react";
import {
  asksFor,
  eventCountsByTask,
  listedTasks,
  emptyDashboard,
  foldDashboard,
  lineageOf,
  openAsks,
  runCountsByType,
  tasksAwaitingAnswers,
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

const ask = (taskId: string, parentTaskId: string, questions: Record<string, string>) =>
  dispatch(taskId, ASK_TASK_TYPE, { parentTaskId, questions });

test("folds the task board and keeps every event in log order", () => {
  const state = fold([
    dispatch("t1", "rebase", { branch: "feat" }),
    enveloped(TaskClaimed.create({ taskId: "t1" })),
  ]);

  expect(state.tasks.get("t1")?.status).toBe("running");
  expect(state.events.map((event) => event.position)).toEqual([1, 2]);
});

test("asks are kept off the task list and derived against the task that raised them", () => {
  const state = fold([
    dispatch("t1"),
    ask("a1", "t1", { base: "Which base branch?", force: "Force push?" }),
  ]);

  expect(listedTasks(state).map((task) => task.taskId)).toEqual(["t1"]);
  expect(tasksAwaitingAnswers(state)).toEqual(new Set(["t1"]));

  const [open] = openAsks(state);
  expect(open?.task.taskId).toBe("a1");
  expect(Object.keys(open!.questions)).toEqual(["base", "force"]);
});

test("an answered ask leaves its answers as the background to the next one", () => {
  const state = fold([
    dispatch("t1"),
    ask("a1", "t1", { base: "Which base branch?" }),
    enveloped(TaskSucceeded.create({ taskId: "a1", data: { answers: { base: "main" } } })),
    ask("a2", "t1", { force: "Force push?" }),
  ]);

  expect(openAsks(state).map((open) => open.task.taskId)).toEqual(["a2"]);
  const [first, second] = asksFor(state, "t1");
  expect(first?.answers).toEqual({ base: "main" });
  expect(second?.answers).toBeUndefined();
});

test("an ask abandoned when its task finished carries the reason", () => {
  const state = fold([
    dispatch("t1"),
    ask("a1", "t1", { base: "Which base branch?" }),
    enveloped(
      TaskFailed.create({ taskId: "a1", data: { reason: "Task \"t1\" succeeded first." } }),
    ),
  ]);

  expect(openAsks(state)).toHaveLength(0);
  const [abandoned] = asksFor(state, "t1");
  expect(abandoned?.answers).toBeUndefined();
  expect(abandoned?.abandonedReason).toBe('Task "t1" succeeded first.');
});

test("counts a task's runs by where they stand, keeping asks out", () => {
  const state = fold([
    dispatch("t1"),
    dispatch("t2"),
    dispatch("t3"),
    dispatch("g1", "groom"),
    enveloped(TaskClaimed.create({ taskId: "t2" })),
    enveloped(TaskSucceeded.create({ taskId: "t3", data: {} })),
    ask("a1", "t1", { base: "Which base branch?" }),
  ]);

  const counts = runCountsByType(state);
  // A succeeded run still counts toward the total; queued means still pending.
  expect(counts.get("rebase")).toEqual({ total: 3, queued: 1, running: 1 });
  expect(counts.get("groom")).toEqual({ total: 1, queued: 1, running: 0 });
  expect(counts.has(ASK_TASK_TYPE)).toBe(false);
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
