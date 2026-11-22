import { useEffect, useState } from "react";
import { createStore, useStelisClient } from "stelisjs/react";
import * as commands from "../../commands/commands.ts";
import * as handlers from "./handlers.ts";
import { initial, reduce, StoreEvent } from "./state.ts";

export const store = createStore({
  commands,
  handlers: Object.values(handlers),
  events: StoreEvent,
  initial,
  reduce,
});

export const { StoreProvider, useStore, useCommands } = store;

export function useCatchingUp(): boolean {
  const client = useStelisClient();
  const [catchingUp, setCatchingUp] = useState(true);
  useEffect(
    () => client.subscribe((snapshot) => setCatchingUp(snapshot.catchingUp)),
    [client],
  );
  return catchingUp;
}
