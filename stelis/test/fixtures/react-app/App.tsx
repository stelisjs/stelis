import { useEffect, useState } from "react";
import { z } from "zod";
import { command } from "../../../src/core/eventsourcing/definitions/command.js";
import {
  event,
  type Envelope,
} from "../../../src/core/eventsourcing/definitions/event.js";
import { eventUnion } from "../../../src/core/eventsourcing/definitions/event-union.js";
import {
  createStore,
  StelisProvider,
  useStelisClient,
} from "../../../src/react/index.js";

export interface Item {
  id: string;
  name: string;
}

export const ITEM_ADDED = "ItemAdded";
export const ADD_ITEM = "AddItem";

const ItemAdded = event(ITEM_ADDED, z.object({ name: z.string() }));
const AddItem = command(ADD_ITEM, z.object({ name: z.string() }));
const ItemEvent = eventUnion(ItemAdded);

export function foldItems(
  items: Item[],
  added: z.infer<typeof ItemEvent>,
  envelope?: Envelope,
): Item[] {
  return [
    ...items,
    { id: envelope?.id ?? added.payload.name, name: added.payload.name },
  ];
}

const { StoreProvider, useStore, useCommands } = createStore({
  commands: { AddItem },
  handlers: [],
  events: ItemEvent,
  initial: [] as Item[],
  reduce: foldItems,
});

function useCatchingUp(): boolean {
  const client = useStelisClient();
  const [catchingUp, setCatchingUp] = useState(true);
  useEffect(
    () => client.subscribe((snapshot) => setCatchingUp(snapshot.catchingUp)),
    [client],
  );
  return catchingUp;
}

export function ItemList() {
  const items = useStore();
  const { AddItem } = useCommands();
  const catchingUp = useCatchingUp();

  if (catchingUp) {
    return <p data-testid="status">Loading…</p>;
  }

  return (
    <>
      <ul data-testid="items">
        {items.map((item) => (
          <li key={item.id}>{item.name}</li>
        ))}
      </ul>
      <button onClick={() => AddItem({ name: "from ui" })}>Add</button>
    </>
  );
}

export function App({ url }: { url?: string }) {
  return (
    <StelisProvider url={url} app="items">
      <StoreProvider>
        <ItemList />
      </StoreProvider>
    </StelisProvider>
  );
}
