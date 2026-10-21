import { describe, expect, test } from "vitest";
import { dispatch, expectProjection, expectRejected, expectTypes, given } from "stelisjs/testing";
import { AddTodo, ArchiveTodo, CompleteTodo, EditTodo } from "../commands/commands.ts";
import {
  EditingStarted,
  FilterChanged,
  TodoAdded,
  TodoArchived,
  TodoEdited,
} from "../events/events.ts";
import { todoList } from "../events/projection.ts";
import { initial, reduce } from "../ui/todos/state.ts";

const archived = {
  todoId: crypto.randomUUID(),
  text: "Buy bread",
  completed: true,
  archived: true,
};

describe("the server", () => {
  test("adds, edits, completes and archives a todo", async () => {
    const { todoId } = await dispatch(AddTodo, { text: "Buy milk" });
    expectTypes(AddTodo, TodoAdded);
    await dispatch(EditTodo, { todoId, text: "Buy oat milk" });
    await dispatch(CompleteTodo, { todoId });
    await dispatch(ArchiveTodo, { todoId });
    expectTypes(ArchiveTodo, TodoArchived);
    expectProjection(todoList, [{ todoId, text: "Buy oat milk", completed: true, archived: true }]);
  });

  test("adds next to the todos already there", async () => {
    given(todoList, [archived]);
    await dispatch(AddTodo, { text: "Buy milk" });
    expectProjection(todoList, [archived, { text: "Buy milk", completed: false }]);
  });

  test("rejects editing an archived todo", async () => {
    given(todoList, [archived]);
    await expectRejected(
      EditTodo,
      { todoId: archived.todoId, text: "Buy oat milk" },
      "An archived todo cannot be edited.",
    );
    expectProjection(todoList, [archived]);
  });
});

describe("the UI state", () => {
  const todoId = "0199e0a4-5b6c-7d8e-9f01-23456789abcd";

  test("folds server and UI events through one reducer", () => {
    let state = reduce(initial, TodoAdded.create({ todoId, text: "Buy milk" }));
    state = reduce(state, FilterChanged.create({ filter: "completed" }));
    expect(state).toEqual({
      todos: [{ todoId, text: "Buy milk", completed: false, archived: false }],
      filter: "completed",
    });
  });

  test("closes the editor once the server records the edit", () => {
    let state = reduce(initial, TodoAdded.create({ todoId, text: "Buy milk" }));
    state = reduce(state, EditingStarted.create({ todoId }));
    expect(state.editing).toBe(todoId);
    state = reduce(state, TodoEdited.create({ todoId, text: "Buy oat milk" }));
    expect(state.editing).toBeUndefined();
    expect(state.todos[0]?.text).toBe("Buy oat milk");
  });
});
