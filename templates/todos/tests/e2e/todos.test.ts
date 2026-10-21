import { describe, test } from "vitest";
import {
  dispatch,
  emit,
  expectPage,
  expectProjection,
  expectRejected,
  expectTypes,
} from "stelisjs/testing";
import {
  AddTodo,
  ArchiveTodo,
  CancelEditing,
  ChangeFilter,
  CompleteTodo,
  DismissError,
  EditTodo,
  StartEditing,
} from "../../commands/commands.ts";
import { TodoAdded, TodoArchived } from "../../events/events.ts";
import { todoList } from "../../events/projection.ts";
import type { State } from "../../ui/todos/state.ts";

describe("the todos page", () => {
  test("shows what it adds, completes and archives", async () => {
    const { todoId } = await dispatch(AddTodo, { text: "Buy milk" });
    expectTypes(AddTodo, TodoAdded);
    await expectPage<State>({ todos: [{ todoId, text: "Buy milk", completed: false }] });

    await dispatch(CompleteTodo, { todoId });
    await expectPage<State>({ todos: [{ todoId, completed: true }] });

    await dispatch(ArchiveTodo, { todoId });
    expectTypes(ArchiveTodo, TodoArchived);
    expectProjection(todoList, [{ todoId, text: "Buy milk", completed: true, archived: true }]);
    await expectPage<State>({ todos: [{ todoId, archived: true }] });
  });

  test("edits a todo through its editor", async () => {
    const { todoId } = await dispatch(AddTodo, { text: "Buy milk" });
    await dispatch(StartEditing, { todoId });
    await expectPage<State>({ editing: todoId });

    await dispatch(CancelEditing, {});
    await expectPage<State>({ editing: undefined });

    await dispatch(StartEditing, { todoId });
    await dispatch(EditTodo, { todoId, text: "Buy oat milk" });
    await expectPage<State>({ editing: undefined, todos: [{ todoId, text: "Buy oat milk" }] });
    expectProjection(todoList, [{ todoId, text: "Buy oat milk" }]);
  });

  test("switches filters and starts from the todos already logged", async () => {
    const todoId = crypto.randomUUID();
    await emit(TodoAdded, { todoId, text: "Buy bread" });
    await emit(TodoArchived, { todoId });
    await expectPage<State>({ filter: "active", todos: [{ todoId, archived: true }] });

    await dispatch(ChangeFilter, { filter: "archived" });
    await expectPage<State>({ filter: "archived" });
  });

  test("shows the server's rejection until it is dismissed", async () => {
    const todoId = crypto.randomUUID();
    await emit(TodoAdded, { todoId, text: "Buy bread" });
    await emit(TodoArchived, { todoId });

    await expectRejected(
      EditTodo,
      { todoId, text: "Buy oat milk" },
      "An archived todo cannot be edited.",
    );
    await expectPage<State>({ error: "An archived todo cannot be edited." });

    await dispatch(DismissError, {});
    await expectPage<State>({ error: undefined });
    expectProjection(todoList, [{ todoId, text: "Buy bread", archived: true }]);
  });
});
