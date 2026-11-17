import type { Scenario } from "stelisjs/testing";
import { AddTodo } from "../../commands/commands.ts";
import { TodoAdded, TodoArchived, TodoCompleted } from "../../events/events.ts";
import { todoList } from "../../events/projection.ts";

const todoId = crypto.randomUUID();

export default {
  description: "adds next to the todos already there",
  given: [
    TodoAdded.create({ todoId, text: "Buy bread" }),
    TodoCompleted.create({ todoId }),
    TodoArchived.create({ todoId }),
  ],
  when: [AddTodo.create({ text: "Buy milk" })],
  expectProjection: [
    todoList,
    [
      { todoId, text: "Buy bread", completed: true, archived: true },
      { text: "Buy milk", completed: false },
    ],
  ],
} satisfies Scenario;
