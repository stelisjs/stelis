import type { Scenario } from "stelisjs/testing";
import { AddTodo } from "../../commands/commands.ts";
import { todoList } from "../../events/projection.ts";

export default {
  description: "adds a todo",
  when: [AddTodo.create({ text: "Buy milk" })],
  expectProjection: [todoList, [{ text: "Buy milk", completed: false }]],
} satisfies Scenario;
