import { eventUnion, projection } from "stelisjs/events";
import type { z } from "zod";
import {
  TodoAdded,
  TodoArchived,
  TodoCompleted,
  TodoEdited,
  TodoReopened,
} from "./events.ts";

export const TodoEvent = eventUnion(
  TodoAdded,
  TodoEdited,
  TodoCompleted,
  TodoReopened,
  TodoArchived,
);
export type TodoEvent = z.infer<typeof TodoEvent>;

export interface Todo {
  todoId: string;
  text: string;
  completed: boolean;
  archived: boolean;
}

export function todos(state: Todo[], event: TodoEvent): Todo[] {
  switch (event.type) {
    case "TodoAdded": {
      const { todoId, text } = event.payload;
      return [...state, { todoId, text, completed: false, archived: false }];
    }
    case "TodoEdited": {
      const { todoId, text } = event.payload;
      return state.map((todo) =>
        todo.todoId === todoId ? { ...todo, text } : todo,
      );
    }
    case "TodoCompleted": {
      const { todoId } = event.payload;
      return state.map((todo) =>
        todo.todoId === todoId ? { ...todo, completed: true } : todo,
      );
    }
    case "TodoReopened": {
      const { todoId } = event.payload;
      return state.map((todo) =>
        todo.todoId === todoId ? { ...todo, completed: false } : todo,
      );
    }
    case "TodoArchived": {
      const { todoId } = event.payload;
      return state.map((todo) =>
        todo.todoId === todoId ? { ...todo, archived: true } : todo,
      );
    }
    default:
      return state;
  }
}

export const todoList = projection(TodoEvent, {
  initial: (): Todo[] => [],
  reduce: todos,
});
