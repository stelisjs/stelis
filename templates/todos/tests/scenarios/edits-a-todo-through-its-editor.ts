import type { Scenario } from "stelisjs/testing";
import { EditTodo, StartEditing } from "../../commands/commands.ts";
import { TodoAdded } from "../../events/events.ts";
import type { State } from "../../ui/todos/state.ts";

const todoId = crypto.randomUUID();

export default {
  description: "edits a todo through its editor",
  given: [TodoAdded.create({ todoId, text: "Buy milk" })],
  when: [
    StartEditing.create({ todoId }),
    EditTodo.create({ todoId, text: "Buy oat milk" }),
  ],
  expectUiState: {
    editing: undefined,
    todos: [{ todoId, text: "Buy oat milk" }],
  },
} satisfies Scenario<State>;
