import { expect, test } from "vitest";
import {
  TaskDispatched,
  TaskSucceeded,
  WORKFLOW_STEP_TASK_TYPE,
  type Envelope,
} from "stelisjs/react";
import { testLog } from "stelisjs/testing";
import { Tick } from "../../../events/events.ts";
import { initial, notes } from "../projection.ts";

const fold = (events: Envelope[]) => events.reduce(notes, initial);

test("a note per tick, in log order", () => {
  const log = testLog();

  const state = fold([log(Tick.create({ n: 1 })), log(Tick.create({ n: 2 }))]);

  expect(state.notes.map((note) => note.n)).toEqual([1, 2]);
});

test("a worker's line lands on the note whose tick asked for it", () => {
  const log = testLog();
  const tick = log(Tick.create({ n: 1 }));

  const state = fold([
    tick,
    log(
      TaskDispatched.create({
        taskId: "t-1",
        taskType: WORKFLOW_STEP_TASK_TYPE,
        input: { workflow: "noteOnTick", command: "claude ..." },
      }),
      { correlationId: tick.id },
    ),
    log(TaskSucceeded.create({ taskId: "t-1", data: { line: "noted" } })),
  ]);

  expect(state.notes).toEqual([{ id: tick.id, n: 1, taskId: "t-1", line: "noted" }]);
});

test("a step dispatched by a different workflow leaves the notes alone", () => {
  const log = testLog();
  const tick = log(Tick.create({ n: 1 }));

  const state = fold([
    tick,
    log(
      TaskDispatched.create({
        taskId: "t-1",
        taskType: WORKFLOW_STEP_TASK_TYPE,
        input: { workflow: "summarizeNotes", command: "claude ..." },
      }),
      { correlationId: tick.id },
    ),
  ]);

  expect(state.notes).toEqual([{ id: tick.id, n: 1 }]);
});

test("a task nothing here dispatched leaves the notes alone", () => {
  const log = testLog();
  const tick = log(Tick.create({ n: 1 }));

  const state = fold([
    tick,
    log(TaskSucceeded.create({ taskId: "t-other", data: { line: "someone else's" } })),
  ]);

  expect(state.notes).toEqual([{ id: tick.id, n: 1 }]);
});
