import type { Scenario } from "stelisjs/testing";
import { ArchiveTodo, CompleteTodo } from "../../commands/commands.ts";
import { TodoAdded } from "../../events/events.ts";
import { todoList } from "../../events/projection.ts";

const todoId = crypto.randomUUID();

export default {
  description: "completes and archives a todo",
  given: [TodoAdded.create({ todoId, text: "Buy milk" })],
  when: [CompleteTodo.create({ todoId }), ArchiveTodo.create({ todoId })],
  expectProjection: [todoList, [{ todoId, completed: true, archived: true }]],
} satisfies Scenario;
