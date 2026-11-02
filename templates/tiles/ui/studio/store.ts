import { createStore } from "stelisjs/react";
import * as commands from "../../commands/commands.ts";
import { initial, reduce, StoreEvent } from "./state.ts";
import {
  changeSkills,
  ChangeSkills,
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

export const { StoreProvider, useStore, useCommands } = createStore({
  commands: {
    ...commands,
    Navigate,
    DismissError,
    FilterCalendar,
    ChangeSkills,
    RefreshCalendar,
    ConnectGoogle,
    FinishGoogleConnect,
    DisconnectGoogle,
  },
  handlers: [
    navigate,
    dismissError,
    filterCalendar,
    changeSkills,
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
