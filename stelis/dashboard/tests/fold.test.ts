// The dashboard's projection, as the pure function it is: no server, no React.

import { beforeEach, expect, test } from "vitest";
import {
  RunStarted,
  RunSucceeded,
  WORKFLOW_STEP_RUN_TYPE,
  type Envelope,
  type PendingEvent,
} from "stelisjs/react";
import {
  eventCountsByRun,
  emptyDashboard,
  foldDashboard,
  lineageOf,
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

const start = (runId: string, input: Record<string, unknown> = {}) =>
  enveloped(RunStarted.create({ runId, runType: WORKFLOW_STEP_RUN_TYPE, input }));

test("folds the run board and keeps every event in log order", () => {
  const state = fold([
    start("t1", { command: "git rebase main" }),
    enveloped(RunSucceeded.create({ runId: "t1", data: {} })),
  ]);

  expect(state.runs.get("t1")?.status).toBe("succeeded");
  expect(state.events.map((event) => event.position)).toEqual([1, 2]);
});

test("counts what a run appended, leaving its own lifecycle out", () => {
  const state = fold([
    enveloped(RunStarted.create({ runId: "t1", runType: WORKFLOW_STEP_RUN_TYPE, input: {} }), {
      runId: "t1",
    }),
    start("t2"),
    enveloped({ type: "Rebased", payload: {} }, { runId: "t1" }),
    enveloped({ type: "Rebased", payload: {} }, { runId: "t1" }),
    enveloped(RunSucceeded.create({ runId: "t1", data: {} }), { runId: "t1" }),
    // A script nothing spawned.
    enveloped({ type: "Rebased", payload: {} }),
  ]);

  const counts = eventCountsByRun(state);
  expect(counts.get("t1")).toBe(2);
  expect(counts.has("t2")).toBe(false);
});

test("lineage walks the causation chain and groups the correlation", () => {
  const trigger = enveloped({ type: "RebaseRequested", payload: {} });
  const started = enveloped(
    RunStarted.create({ runId: "t1", runType: WORKFLOW_STEP_RUN_TYPE, input: {} }),
    { causationId: trigger.id },
  );
  const done = enveloped(RunSucceeded.create({ runId: "t1", data: {} }), {
    causationId: started.id,
  });
  const unrelated = enveloped(
    RunStarted.create({ runId: "t2", runType: WORKFLOW_STEP_RUN_TYPE, input: {} }),
    { correlationId: "corr-2" },
  );

  const lineage = lineageOf(fold([trigger, started, done, unrelated]), done);

  expect(lineage.causation.map((event) => event.id)).toEqual([trigger.id, started.id, done.id]);
  expect(lineage.correlated.map((event) => event.id)).toEqual([trigger.id, started.id, done.id]);
});
