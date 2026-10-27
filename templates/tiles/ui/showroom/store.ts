import { createStore } from "stelisjs/react";
import * as commands from "../../commands/commands.ts";
import { initial, reduce, StoreEvent } from "./state.ts";
import {
  CommandFailed,
  dismissError,
  DismissError,
  navigate,
  Navigate,
  sendEnquiry,
  SendEnquiry,
} from "./ui.ts";

export const { StoreProvider, useStore, useCommands } = createStore({
  commands: {
    ...commands,
    Navigate,
    SendEnquiry,
    DismissError,
  },
  handlers: [navigate, sendEnquiry, dismissError],
  events: StoreEvent,
  initial,
  reduce,
  failed: CommandFailed,
});
