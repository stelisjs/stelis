import type { Scenario } from "stelisjs/testing";
import { ChangeFilter } from "../../commands/commands.ts";
import { TodoAdded, TodoArchived } from "../../events/events.ts";
import type { State } from "../../ui/todos/state.ts";

const todoId = crypto.randomUUID();

export default {
  description: "shows archived todos under their filter",
  given: [
    TodoAdded.create({ todoId, text: "Buy bread" }),
    TodoArchived.create({ todoId }),
  ],
  when: [ChangeFilter.create({ filter: "archived" })],
  expectUiState: { filter: "archived" },
} satisfies Scenario<State>;
