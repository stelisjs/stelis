import { createStore } from "stelisjs/react";
import * as commands from "../../commands/commands.ts";
import { CommandFailed } from "../../events/events.ts";
import { cancelEditing, changeFilter, dismissError, startEditing } from "./handlers.ts";
import { initial, reduce, StoreEvent } from "./state.ts";

export const { StoreProvider, useStore, useCommands } = createStore({
  commands,
  handlers: [startEditing, cancelEditing, changeFilter, dismissError],
  events: StoreEvent,
  initial,
  reduce,
  failed: CommandFailed,
});
