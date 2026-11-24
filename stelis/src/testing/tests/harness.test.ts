import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import { z } from "zod";
import { command } from "../../core/eventsourcing/definitions/command.js";
import { event } from "../../core/eventsourcing/definitions/event.js";
import { projection } from "../../core/eventsourcing/definitions/projection.js";
import {
  defineHandler,
  defineProcessManager,
  defineRunHandler,
} from "../../core/runs/definitions/reaction.js";
import { CommandHandled } from "../../core/system/events/stelis-events.js";
import { ExecuteCliCommand } from "../../core/system/commands/stelis-commands.js";
import { executeCliCommandHandler } from "../../core/runs/handlers/execute-cli-command.js";
import {
  app,
  appended,
  dispatch,
  drive,
  emit,
  expectEvent,
  expectEvents,
  expectFailed,
  expectProjection,
  expectRejected,
  expectTypes,
  given,
  play,
  state,
  steps,
  setupApp,
  type Scenario,
} from "../harness.js";
import { MatchError, matches } from "../match.js";
import { local } from "../../core/config/definitions/api.js";

const AddTodo = command("AddTodo", z.object({ text: z.string() }), {
  result: z.object({ todoId: z.string() }),
});
const ArchiveTodo = command("ArchiveTodo", z.object({ todoId: z.string() }));
const Plan = command("Plan", z.object({ topic: z.string() }));
const Forget = command("Forget", z.object({}));
const Stall = command("Stall", z.object({}));
const Schedule = command("Schedule", z.object({ todoId: z.string() }));
const Remind = command(
  "Remind",
  z.object({ todoId: z.string(), by: z.string() }),
);
const TodoAdded = event(
  "TodoAdded",
  z.object({ todoId: z.string(), text: z.string() }),
);
const TodoArchived = event("TodoArchived", z.object({ todoId: z.string() }));
const Planned = event("Planned", z.object({ plan: z.string() }));
const TodoDue = event("TodoDue", z.object({ todoId: z.string() }));

const reminder = (by: string, debounce?: number) =>
  defineProcessManager({
    trigger: TodoDue,
    debounce,
    handler: async ({ payload }, { sendCommand }) => {
      await sendCommand(Remind.create({ todoId: payload.todoId, by }));
    },
  });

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
        todo.todoId === entry.payload.todoId
          ? { ...todo, archived: true }
          : todo,
      );
    }
    return todos;
  },
});

let next = 0;

setupApp(
  {
    api: local({ db: "postgres://unused" }),
    events: { TodoAdded, TodoArchived, Planned, TodoDue },
    commands: { AddTodo, ArchiveTodo, Plan, Forget, Stall, Schedule, Remind },
    processManagers: {
      remind: reminder("remind"),
      nag: reminder("nag", 60_000),
    },
    handlers: [
      executeCliCommandHandler,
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
          const todo = (await getState(todoList)).find(
            (item) => item.todoId === payload.todoId,
          );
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
      defineHandler({
        trigger: Schedule,
        handler: async ({ payload }, { emit }) => {
          await emit(TodoDue.create({ todoId: payload.todoId }));
        },
      }),
      defineHandler({
        trigger: Remind,
        handler: async () => {},
      }),
      defineRunHandler({
        trigger: Stall,
        handler: async (_, { execute }) => {
          await execute({
            command: "stall",
            endOn: (entry, { runId }) =>
              Planned.is(entry) && entry.runId === runId,
          });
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
  await expectRejected(
    ArchiveTodo,
    { todoId: "test" },
    "The todo is already archived.",
  );
  await dispatch(AddTodo, { text: "Buy milk" });
  expectProjection(todoList, [archived, { text: "Buy milk" }]);
  expect(state(todoList)).toHaveLength(2);
});

test("a rejection, a failure and a missing handler each throw from dispatch", async () => {
  await expect(dispatch(ArchiveTodo, { todoId: "nope" })).rejects.toThrow(
    "ArchiveTodo was rejected: There is no such todo.",
  );
  await expect(
    expectRejected(ArchiveTodo, { todoId: "nope" }, /archived/),
  ).rejects.toThrow(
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
  expect(() => expectProjection(todoList, [{ text: "Nothing" }])).toThrow(
    MatchError,
  );
  try {
    expectEvents(TodoAdded, [{ text: "Nothing" }]);
  } catch (err) {
    expect(err).toMatchObject({
      actual: [],
      expected: [{ text: "Nothing" }],
      showDiff: true,
    });
  }
});

function fakePage(): [type: string, index: number][] {
  const played: [string, number][] = [];
  drive({
    async dispatch(type, payload) {
      const { command, handled } = await app().append({
        kind: "command",
        type,
        payload,
      });
      return { commandId: command.id, handled };
    },
    async settled() {},
    async played(command, index) {
      played.push([command.type, index]);
    },
    async uiState() {
      return { filter: "archived", editing: undefined };
    },
  });
  return played;
}

const archiving: Scenario<{ filter: string; editing?: string }> = {
  description: "archives a todo",
  given: [TodoAdded.create({ todoId: "a", text: "Buy milk" })],
  when: [
    AddTodo.create({ text: "Buy bread" }),
    ArchiveTodo.create({ todoId: "a" }),
  ],
  expectProjection: [
    todoList,
    [{ todoId: "a", archived: true }, { text: "Buy bread" }],
  ],
  expectUiState: { filter: "archived" },
};

test("a scenario appends its given events, plays its commands in order and checks both states", async () => {
  const played = fakePage();
  await play(archiving);
  expect(
    app()
      .log.filter((entry) => !CommandHandled.is(entry))
      .map((entry) => entry.type),
  ).toEqual([
    "TodoAdded",
    "AddTodo",
    "TodoAdded",
    "ArchiveTodo",
    "TodoArchived",
  ]);
  expect(played).toEqual([
    ["AddTodo", 0],
    ["ArchiveTodo", 1],
  ]);
});

test("a scenario fails when the projection differs", async () => {
  fakePage();
  await expect(
    play({
      ...archiving,
      expectProjection: [todoList, [{ todoId: "a", archived: false }]],
    }),
  ).rejects.toThrow(MatchError);
});

test("a scenario fails when the UI state differs", async () => {
  fakePage();
  await expect(
    play({ ...archiving, expectUiState: { filter: "active" } }),
  ).rejects.toThrow(MatchError);
});

test("a scenario expects its last command rejected only when it names the reason", async () => {
  fakePage();
  const twice = (todoId: string): Scenario => ({
    description: "archives a todo twice",
    given: [TodoAdded.create({ todoId, text: "Buy milk" })],
    when: [ArchiveTodo.create({ todoId }), ArchiveTodo.create({ todoId })],
  });
  await play({ ...twice("a"), rejected: "The todo is already archived." });
  await expect(
    play({ ...twice("b"), rejected: /no such todo/ }),
  ).rejects.toThrow(
    'ArchiveTodo was rejected with "The todo is already archived.", not /no such todo/',
  );
});

test("a scenario fails when a command it does not expect rejected is rejected", async () => {
  fakePage();
  await expect(
    play({
      description: "archives nothing",
      when: [ArchiveTodo.create({ todoId: "nope" })],
    }),
  ).rejects.toThrow("ArchiveTodo was rejected: There is no such todo.");
});

test("a scenario fails when its rejected command is done", async () => {
  fakePage();
  await expect(
    play({
      description: "adds a todo",
      when: [AddTodo.create({ text: "Buy milk" })],
      rejected: "No.",
    }),
  ).rejects.toThrow("Expected AddTodo to be rejected, but it was done");
});

test("a scenario expects its last command failed when it names the reason", async () => {
  fakePage();
  const forgets: Scenario = {
    description: "forgets",
    when: [Forget.create({})],
  };
  await play({ ...forgets, failed: "after appending" });
  await expect(
    play({ ...forgets, rejected: "after appending" }),
  ).rejects.toThrow("Expected Forget to be rejected, but it was failed");
});

test("a scenario's given events start no process manager, and its commands' events do", async () => {
  fakePage();
  const reminders = () =>
    app()
      .log.filter((entry) => Remind.is(entry))
      .map((entry) => entry.payload);
  await play({
    description: "remembers a due todo",
    given: [TodoDue.create({ todoId: "a" })],
    when: [],
  });
  await app().flushDebounced();
  expect(reminders()).toEqual([]);
  await play({
    description: "schedules a todo",
    when: [Schedule.create({ todoId: "b" })],
  });
  await app().flushDebounced();
  expect(reminders()).toEqual([
    { todoId: "b", by: "remind" },
    { todoId: "b", by: "nag" },
  ]);
});

test("a scenario needs a UI store", async () => {
  await expect(play(archiving)).rejects.toThrow("play() needs a UI store");
});
