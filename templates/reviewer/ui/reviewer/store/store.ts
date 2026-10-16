import { useEffect, useState } from "react";
import { createStore, useStelisClient } from "stelisjs/react";
import * as commands from "../../../commands/commands.ts";
import { CommandFailed } from "../../../events/events.ts";
import * as handlers from "./handlers.ts";
import { initial, reduce, StoreEvent } from "./state.ts";

export const { StoreProvider, useStore, useCommands } = createStore({
  commands,
  handlers: Object.values(handlers),
  events: StoreEvent,
  initial,
  reduce,
  failed: CommandFailed,
});

export function useCatchingUp(): boolean {
  const client = useStelisClient();
  const [catchingUp, setCatchingUp] = useState(true);
  useEffect(() => client.subscribe((snapshot) => setCatchingUp(snapshot.catchingUp)), [client]);
  return catchingUp;
}
