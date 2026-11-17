import { createStore } from "stelisjs/react";
import * as commands from "../../commands/commands.ts";
import { CommandFailed } from "../../events/events.ts";
import * as handlers from "./handlers.ts";
import { routeOf } from "./route.ts";
import { initial, reduce, StoreEvent } from "./state.ts";

export const store = createStore({
  commands,
  handlers: Object.values(handlers),
  events: StoreEvent,
  initial: { ...initial, ...routeOf(location.pathname) },
  reduce,
  failed: CommandFailed,
});

export const { StoreProvider, useStore, useCommands } = store;
