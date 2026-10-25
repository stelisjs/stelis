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
  sendSampleRequest,
  SendSampleRequest,
} from "./ui.ts";

export const { StoreProvider, useStore, useCommands } = createStore({
  commands: {
    ...commands,
    Navigate,
    SendSampleRequest,
    SendEnquiry,
    DismissError,
  },
  handlers: [navigate, sendSampleRequest, sendEnquiry, dismissError],
  events: StoreEvent,
  initial,
  reduce,
  failed: CommandFailed,
});
