import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import { z } from "zod";
import { command } from "../../core/events/command.js";
import { event } from "../../core/events/event.js";
import { projection } from "../../core/events/projection.js";
import { defineHandler, defineStepHandler } from "../../core/runs/reaction.js";
import { ExecuteCliCommand } from "../../core/system/stelis-events.js";
import {
  appended,
  dispatch,
  emit,
  expectEvent,
  expectEvents,
  expectFailed,
  expectProjection,
  expectRejected,
  expectTypes,
  given,
  state,
  steps,
  setupApp,
} from "../harness.js";
import { MatchError, matches } from "../match.js";

const AddTodo = command("AddTodo", z.object({ text: z.string() }), {
  result: z.object({ todoId: z.string() }),
});
const ArchiveTodo = command("ArchiveTodo", z.object({ todoId: z.string() }));
const Plan = command("Plan", z.object({ topic: z.string() }));
const Forget = command("Forget", z.object({}));
const Stall = command("Stall", z.object({}));
const TodoAdded = event("TodoAdded", z.object({ todoId: z.string(), text: z.string() }));
const TodoArchived = event("TodoArchived", z.object({ todoId: z.string() }));
const Planned = event("Planned", z.object({ plan: z.string() }));

interface Todo {
  todoId: string;
  text: string;
  archived: boolean;
}

const todoList = projection([TodoAdded, TodoArchived], {
  initial: (): Todo[] => [],
  reduce: (todos, entry) => {
    if (TodoAdded.is(entry)) {
      return [...todos, { ...entry.payload, archived: false }];
    }
    if (TodoArchived.is(entry)) {
      return todos.map((todo) =>
        todo.todoId === entry.payload.todoId ? { ...todo, archived: true } : todo,
      );
    }
    return todos;
  },
});

let next = 0;

setupApp(
  {
    db: "postgres://unused",
    events: { TodoAdded, TodoArchived, Planned },
    commands: { AddTodo, ArchiveTodo, Plan, Forget, Stall },
    handlers: [
      defineHandler({
        trigger: AddTodo,
        handler: async ({ payload }, { emit }) => {
          const todoId = `todo-${++next}`;
          await emit(TodoAdded.create({ todoId, text: payload.text }));
          return { todoId };
        },
      }),
      defineHandler({
        trigger: ArchiveTodo,
        handler: async ({ payload }, { getState, emit }) => {
          const todo = (await getState(todoList)).find((item) => item.todoId === payload.todoId);
          if (!todo) {
            throw new Error("There is no such todo.");
          }
          if (todo.archived) {
            throw new Error("The todo is already archived.");
          }
          await emit(TodoArchived.create({ todoId: todo.todoId }));
        },
      }),
      defineHandler({
        trigger: Forget,
        handler: async (_, { emit }) => {
          await emit(TodoArchived.create({ todoId: "none" }));
          throw new Error("after appending");
        },
      }),
      defineHandler({
        trigger: Plan,
        handler: async ({ payload }, { sendCommand, emit }) => {
          const ran = await sendCommand(
            ExecuteCliCommand.create({ command: `plan ${payload.topic}` }),
          );
          if (ran.status !== "done") {
            throw new Error(ran.reason);
          }
          const { exitCode, output } = ran.result!;
          if (exitCode === 0) {
            await emit(Planned.create({ plan: output }));
          }
        },
      }),
      defineStepHandler({
        trigger: Stall,
        handler: async (_, { execute }) => {
          await execute({ command: "stall", endOn: Planned });
        },
      }),
    ],
  },
  { beforeEach, afterEach },
);

const archived: Todo = { todoId: "test", text: "Buy oat milk", archived: true };

test("a dispatched command returns its typed result and leaves its events behind", async () => {
  const { todoId } = await dispatch(AddTodo, { text: "Buy milk" });
  expectTypes(AddTodo, TodoAdded);
  expectEvent(TodoAdded, { text: "Buy milk" });
  expectEvents(TodoAdded, [{ todoId, text: "Buy milk" }]);
  expectProjection(todoList, [{ text: "Buy milk", archived: false }]);
});

test("a command dispatched for a run carries its runId", async () => {
  await dispatch(AddTodo, { text: "Buy milk" }, { runId: "run-1" });
  expect(appended().find((entry) => AddTodo.is(entry))?.runId).toBe("run-1");
});

test("a seeded projection is what handlers and expectations getState, with later events on top", async () => {
  given(todoList, [archived]);
  await expectRejected(ArchiveTodo, { todoId: "test" }, "The todo is already archived.");
  await dispatch(AddTodo, { text: "Buy milk" });
  expectProjection(todoList, [archived, { text: "Buy milk" }]);
  expect(state(todoList)).toHaveLength(2);
});

test("a rejection, a failure and a missing handler each throw from dispatch", async () => {
  await expect(dispatch(ArchiveTodo, { todoId: "nope" })).rejects.toThrow(
    "ArchiveTodo was rejected: There is no such todo.",
  );
  await expect(expectRejected(ArchiveTodo, { todoId: "nope" }, /archived/)).rejects.toThrow(
    'ArchiveTodo was rejected with "There is no such todo.", not /archived/',
  );
  await expectFailed(Forget, {}, "after appending");
  await expect(expectRejected(AddTodo, { text: "x" })).rejects.toThrow(
    "Expected AddTodo to be rejected, but it was done",
  );
});

test("a command whose handler never returns is still in flight when dispatch returns", async () => {
  steps(() => new Promise(() => {}));
  expect(await dispatch(Stall, {})).toEqual({});
  expectTypes(Stall, "stelis.RunStarted");
  await expect(expectFailed(Stall, {})).rejects.toThrow(
    "Expected Stall to be failed, but it was still in flight",
  );
});

test("CLI commands run the script given to `steps`, and an emit settles like a dispatch", async () => {
  steps(({ command }) => ({ output: command.toUpperCase() }));
  await dispatch(Plan, { topic: "lunch" });
  expectEvent(Planned, { plan: "PLAN LUNCH" });
  await emit(TodoAdded, { todoId: "x", text: "Emitted" });
  expectTypes(TodoAdded);
  expectProjection(todoList, [{ todoId: "x" }]);
});

test("an expectation that misses shows only what it named", () => {
  expect(matches({ a: 1, b: [1, 2] }, { b: [1, 2] })).toBe(true);
  expect(matches({ a: 1, b: [1, 2] }, { b: [1] })).toBe(false);
  expect(matches({ at: new Date(5) }, { at: new Date(5) })).toBe(true);
  expect(matches("x", expect.any(String))).toBe(true);
  expect(() => expectProjection(todoList, [{ text: "Nothing" }])).toThrow(MatchError);
  try {
    expectEvents(TodoAdded, [{ text: "Nothing" }]);
  } catch (err) {
    expect(err).toMatchObject({ actual: [], expected: [{ text: "Nothing" }], showDiff: true });
  }
});
