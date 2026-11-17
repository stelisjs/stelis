import type { Scenario } from "stelisjs/testing";
import { CancelEditing, StartEditing } from "../../commands/commands.ts";
import { TodoAdded } from "../../events/events.ts";
import type { State } from "../../ui/todos/state.ts";

const todoId = crypto.randomUUID();

export default {
  description: "cancels editing",
  given: [TodoAdded.create({ todoId, text: "Buy milk" })],
  when: [StartEditing.create({ todoId }), CancelEditing.create({})],
  expectUiState: { editing: undefined },
} satisfies Scenario<State>;
