import {
  local,
  chatHandlers,
  executeCliCommandHandler,
  readSessionTitleHandler,
  reopenRunHandler,
  runAgentSessionHandler,
  type StelisConfig,
} from "stelisjs";
import * as events from "./events/events.ts";
import * as commands from "./commands/commands.ts";
import { addTodo, archiveTodo, completeTodo, editTodo, reopenTodo } from "./handlers/todos.ts";

export default {
  api: local({
    db: process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis",
    port: 1234,
  }),
  events,
  commands,
  handlers: [
    executeCliCommandHandler,
    reopenRunHandler,
    runAgentSessionHandler,
    readSessionTitleHandler,
    ...chatHandlers,
    addTodo,
    editTodo,
    completeTodo,
    reopenTodo,
    archiveTodo,
  ],
  ui: [{ port: 1236, entrypoint: "./ui/todos" }],
} satisfies StelisConfig;
