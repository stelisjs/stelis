import { StopWorkflow } from "stelisjs/events";
import { createStore, ReopenRun } from "stelisjs/react";
import * as commands from "../../commands/commands.ts";
import { CommandFailed } from "../../events/events.ts";
import * as handlers from "./handlers.ts";
import { routeOf } from "./route.ts";
import { initialAt, reduce, StoreEvent } from "./state.ts";

export const store = createStore({
  commands: { ...commands, ReopenRun, StopWorkflow },
  handlers: Object.values(handlers),
  events: StoreEvent,
  initial: initialAt(routeOf(location.pathname)),
  reduce,
  snapshot: "page",
  failed: {
    name: CommandFailed.name,
    create: ({ reason }) =>
      CommandFailed.create({ id: crypto.randomUUID(), reason }),
  },
});

export const { StoreProvider, useStore, useCommands } = store;
