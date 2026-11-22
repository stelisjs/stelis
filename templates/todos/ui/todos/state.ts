import { eventUnion } from "stelisjs/events";
import type { z } from "zod";
import {
  CommandFailed,
  EditingCancelled,
  EditingStarted,
  ErrorDismissed,
  FilterChanged,
} from "../../events/events.ts";
import { TodoEvent, todos, type Todo } from "../../events/projection.ts";
import type { Filter } from "../../events/schema.ts";

export const StoreEvent = eventUnion(
  TodoEvent,
  EditingStarted,
  EditingCancelled,
  FilterChanged,
  CommandFailed,
  ErrorDismissed,
);
export type StoreEvent = z.infer<typeof StoreEvent>;

export interface State {
  todos: Todo[];
  filter: Filter;
  editing?: string;
  error?: string;
}

export const initial: State = { todos: [], filter: "active" };

export function reduce(state: State, event: StoreEvent): State {
  switch (event.type) {
    case "EditingStarted":
      return { ...state, editing: event.payload.todoId };
    case "EditingCancelled":
      return { ...state, editing: undefined };
    case "TodoEdited": {
      const editing =
        state.editing === event.payload.todoId ? undefined : state.editing;
      return { ...state, todos: todos(state.todos, event), editing };
    }
    case "FilterChanged":
      return { ...state, filter: event.payload.filter, editing: undefined };
    case "CommandFailed":
      return { ...state, error: event.payload.reason };
    case "ErrorDismissed":
      return { ...state, error: undefined };
    default:
      return { ...state, todos: todos(state.todos, event) };
  }
}
