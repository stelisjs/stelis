import { randomUUID } from "node:crypto";
import { defineHandler } from "stelisjs";
import {
  AddTodo,
  ArchiveTodo,
  CompleteTodo,
  EditTodo,
  ReopenTodo,
} from "../commands/commands.ts";
import {
  TodoAdded,
  TodoArchived,
  TodoCompleted,
  TodoEdited,
  TodoReopened,
} from "../events/events.ts";
import { todoList } from "../events/projection.ts";

export const addTodo = defineHandler({
  trigger: AddTodo,
  handler: async ({ payload }, { emit }) => {
    const todoId = randomUUID();
    await emit(TodoAdded.create({ todoId, text: payload.text }));
    return { todoId };
  },
});

export const editTodo = defineHandler({
  trigger: EditTodo,
  handler: async ({ payload }, { getState, emit }) => {
    const todo = (await getState(todoList)).find(
      (item) => item.todoId === payload.todoId,
    );
    if (!todo) {
      throw new Error("There is no such todo.");
    }
    if (todo.archived) {
      throw new Error("An archived todo cannot be edited.");
    }
    await emit(TodoEdited.create({ todoId: todo.todoId, text: payload.text }));
  },
});

export const completeTodo = defineHandler({
  trigger: CompleteTodo,
  handler: async ({ payload }, { getState, emit }) => {
    const todo = (await getState(todoList)).find(
      (item) => item.todoId === payload.todoId,
    );
    if (!todo) {
      throw new Error("There is no such todo.");
    }
    if (todo.archived) {
      throw new Error("An archived todo cannot be completed.");
    }
    await emit(TodoCompleted.create({ todoId: todo.todoId }));
  },
});

export const reopenTodo = defineHandler({
  trigger: ReopenTodo,
  handler: async ({ payload }, { getState, emit }) => {
    const todo = (await getState(todoList)).find(
      (item) => item.todoId === payload.todoId,
    );
    if (!todo) {
      throw new Error("There is no such todo.");
    }
    if (todo.archived) {
      throw new Error("An archived todo cannot be reopened.");
    }
    await emit(TodoReopened.create({ todoId: todo.todoId }));
  },
});

export const archiveTodo = defineHandler({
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
});
