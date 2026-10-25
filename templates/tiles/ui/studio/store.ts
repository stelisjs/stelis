import { createStore } from "stelisjs/react";
import * as commands from "../../commands/commands.ts";
import { initial, reduce, StoreEvent } from "./state.ts";
import { CommandFailed, dismissError, DismissError, navigate, Navigate } from "./ui.ts";

export const { StoreProvider, useStore, useCommands } = createStore({
  commands: { ...commands, Navigate, DismissError },
  handlers: [navigate, dismissError],
  events: StoreEvent,
  initial,
  reduce,
  failed: CommandFailed,
});
