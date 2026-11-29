import {
  local,
  channelHandlers,
  executeCliCommandHandler,
  readSessionTitleHandler,
  reopenRunHandler,
  runAgentSessionHandler,
  type StelisConfig,
} from "stelisjs";
import * as events from "./events/events.ts";
import * as commands from "./commands/commands.ts";
import {
  addTodo,
  archiveTodo,
  completeTodo,
  editTodo,
  reopenTodo,
} from "./handlers/todos.ts";

export default {
  api: local({ port: 1234 }),
  events,
  commands,
  handlers: [
    executeCliCommandHandler,
    reopenRunHandler,
    runAgentSessionHandler,
    readSessionTitleHandler,
    ...channelHandlers,
    addTodo,
    editTodo,
    completeTodo,
    reopenTodo,
    archiveTodo,
  ],
  ui: [{ port: 1236, entrypoint: "./ui/todos" }],
} satisfies StelisConfig;
