import { createStore } from "stelisjs/react";
import * as commands from "../../commands/commands.ts";
import { initial, reduce, StoreEvent } from "./state.ts";
import {
  changeColour,
  ChangeColour,
  changePlanSettings,
  ChangePlanSettings,
  CommandFailed,
  connectGoogle,
  ConnectGoogle,
  disconnectGoogle,
  DisconnectGoogle,
  dismissError,
  DismissError,
  filterCalendar,
  FilterCalendar,
  finishGoogleConnect,
  FinishGoogleConnect,
  navigate,
  Navigate,
  refreshCalendar,
  RefreshCalendar,
} from "./ui.ts";

export const store = createStore({
  commands: {
    ...commands,
    Navigate,
    DismissError,
    FilterCalendar,
    ChangePlanSettings,
    ChangeColour,
    RefreshCalendar,
    ConnectGoogle,
    FinishGoogleConnect,
    DisconnectGoogle,
  },
  handlers: [
    navigate,
    dismissError,
    filterCalendar,
    changePlanSettings,
    changeColour,
    refreshCalendar,
    connectGoogle,
    finishGoogleConnect,
    disconnectGoogle,
  ],
  events: StoreEvent,
  initial,
  reduce,
  failed: CommandFailed,
});

export const { StoreProvider, useStore, useCommands } = store;
