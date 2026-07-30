// The smallest complete Orchid UI: fold the log into a list, emit an event back.
// A fixture rather than a test so both the React client's tests and the UI
// serving tests render the same app.

import { OrchidProvider, useOrchid, useProjection } from "../../../src/react/index.js";
import type { Envelope } from "../../../src/event-store/event.js";

export interface Item {
  id: string;
  name: string;
}

export const ITEM_ADDED = "ItemAdded";

export function foldItems(items: Item[], event: Envelope): Item[] {
  if (event.type !== ITEM_ADDED) return items;
  const { name } = event.payload as { name: string };
  return [...items, { id: event.id, name }];
}

export function ItemList() {
  const { state, catchingUp } = useProjection(foldItems, [] as Item[]);
  const { emit } = useOrchid();

  if (catchingUp) return <p data-testid="status">Loading…</p>;

  return (
    <>
      <ul data-testid="items">
        {state.map((item) => (
          <li key={item.id}>{item.name}</li>
        ))}
      </ul>
      <button onClick={() => void emit({ type: ITEM_ADDED, payload: { name: "from ui" } })}>
        Add
      </button>
    </>
  );
}

export function App({ url }: { url?: string }) {
  return (
    <OrchidProvider url={url} app="items">
      <ItemList />
    </OrchidProvider>
  );
}
