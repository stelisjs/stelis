import { createStore } from "stelisjs/react";
import * as commands from "../../commands/commands.ts";
import { initial, reduce, StoreEvent } from "./state.ts";
import {
  CommandFailed,
  dismissError,
  DismissError,
  navigate,
  Navigate,
  saveDraft,
  SaveDraft,
  sendEnquiry,
  SendEnquiry,
} from "./ui.ts";

export const store = createStore({
  commands: {
    ...commands,
    Navigate,
    SaveDraft,
    SendEnquiry,
    DismissError,
  },
  handlers: [navigate, saveDraft, sendEnquiry, dismissError],
  events: StoreEvent,
  initial,
  reduce,
  failed: CommandFailed,
});

export const { StoreProvider, useStore, useCommands } = store;
