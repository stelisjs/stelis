import { StelisProvider, useStelis, useProjection } from "../../../src/react/index.js";
import type { Envelope } from "../../../src/core/events/event.js";

export interface Item {
  id: string;
  name: string;
}

export const ITEM_ADDED = "ItemAdded";
export const ADD_ITEM = "AddItem";

export function foldItems(items: Item[], event: Envelope): Item[] {
  if (event.type !== ITEM_ADDED) return items;
  const { name } = event.payload as { name: string };
  return [...items, { id: event.id, name }];
}

export function ItemList() {
  const { state, catchingUp } = useProjection(foldItems, [] as Item[]);
  const { send } = useStelis();

  if (catchingUp) return <p data-testid="status">Loading…</p>;

  return (
    <>
      <ul data-testid="items">
        {state.map((item) => (
          <li key={item.id}>{item.name}</li>
        ))}
      </ul>
      <button
        onClick={() => void send({ kind: "command", type: ADD_ITEM, payload: { name: "from ui" } })}
      >
        Add
      </button>
    </>
  );
}

export function App({ url }: { url?: string }) {
  return (
    <StelisProvider url={url} app="items">
      <ItemList />
    </StelisProvider>
  );
}
