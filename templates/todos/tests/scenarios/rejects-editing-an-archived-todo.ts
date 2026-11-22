import type { Scenario } from "stelisjs/testing";
import { EditTodo } from "../../commands/commands.ts";
import { TodoAdded, TodoArchived } from "../../events/events.ts";
import type { State } from "../../ui/todos/state.ts";

const todoId = crypto.randomUUID();

export default {
  description: "rejects editing an archived todo",
  given: [
    TodoAdded.create({ todoId, text: "Buy bread" }),
    TodoArchived.create({ todoId }),
  ],
  when: [EditTodo.create({ todoId, text: "Buy oat milk" })],
  rejected: "An archived todo cannot be edited.",
  expectUiState: { error: "An archived todo cannot be edited." },
} satisfies Scenario<State>;
