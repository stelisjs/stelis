import { afterEach, describe, expect, test } from "vitest";
import { testApp, type TestApp } from "stelisjs/testing";
import config from "../config.ts";
import { AddTodo, ArchiveTodo, CompleteTodo, EditTodo } from "../commands/commands.ts";
import { EditingStarted, FilterChanged, TodoAdded, TodoEdited } from "../events/events.ts";
import { todoList } from "../events/projection.ts";
import { initial, reduce } from "../ui/todos/state.ts";

let app: TestApp;

afterEach(async () => {
  await app?.stop();
});

describe("the server", () => {
  test("adds, edits, completes and archives a todo", async () => {
    app = await testApp(config);
    const added = await app.send(AddTodo.create({ text: "Buy milk" }));
    const { todoId } = added.result as { todoId: string };
    await app.send(EditTodo.create({ todoId, text: "Buy oat milk" }));
    await app.send(CompleteTodo.create({ todoId }));
    await app.send(ArchiveTodo.create({ todoId }));
    expect(await app.fold(todoList)).toEqual([
      { todoId, text: "Buy oat milk", completed: true, archived: true },
    ]);
  });

  test("rejects editing an archived todo", async () => {
    app = await testApp(config);
    const added = await app.send(AddTodo.create({ text: "Buy milk" }));
    const { todoId } = added.result as { todoId: string };
    await app.send(ArchiveTodo.create({ todoId }));
    const edit = await app.send(EditTodo.create({ todoId, text: "Buy oat milk" }));
    expect(edit.status).toBe("rejected");
    expect(edit.reason).toBe("An archived todo cannot be edited.");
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
