import type { Scenario } from "stelisjs/testing";
import { ReopenTodo } from "../../commands/commands.ts";
import { TodoAdded, TodoCompleted } from "../../events/events.ts";
import { todoList } from "../../events/projection.ts";

const todoId = crypto.randomUUID();

export default {
  description: "reopens a completed todo",
  given: [
    TodoAdded.create({ todoId, text: "Buy milk" }),
    TodoCompleted.create({ todoId }),
  ],
  when: [ReopenTodo.create({ todoId })],
  expectProjection: [todoList, [{ todoId, completed: false }]],
} satisfies Scenario;
