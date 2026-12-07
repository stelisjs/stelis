import { useSyncExternalStore } from "react";
import {
  CHAT_SNAPSHOT,
  chatProjection,
  type Chats,
} from "../core/bots/projections/chat-projection.js";
import type { StelisClient } from "./client.js";
import { foldFromSnapshot } from "./fold-from-snapshot.js";
import { useStelisClient } from "./provider.js";
import { selection } from "./store.js";

interface ChatsSource {
  get: () => Chats;
  subscribe: (listener: () => void) => () => void;
}

const empty = chatProjection.initial();
const sources = new WeakMap<StelisClient, ChatsSource>();

function sourceOf(client: StelisClient): ChatsSource {
  const known = sources.get(client);
  if (known !== undefined) {
    return known;
  }
  const listeners = new Set<() => void>();
  let state = empty;
  let unsubscribe: (() => void) | undefined;
  const source: ChatsSource = {
    get: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      if (unsubscribe === undefined) {
        const fold = foldFromSnapshot(CHAT_SNAPSHOT, chatProjection);
        unsubscribe = client.subscribe((stream) => {
          const next = fold(stream);
          if (next !== state) {
            state = next;
            for (const each of listeners) {
              each();
            }
          }
        });
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          unsubscribe?.();
          unsubscribe = undefined;
        }
      };
    },
  };
  sources.set(client, source);
  return source;
}

/**
 * Every channel's entries, direct messages and bots made in the chat, as
 * `<Chat>` shows them, live from the UI's `channelSnapshots`. Every caller on
 * one client shares one fold, and re-renders only when `select` returns a
 * value that is not `Object.is` the previous one.
 *
 * ```ts
 * const direct = useChats((chats) => chats.direct[bot]);
 * ```
 */
export function useChats<Selected = Chats>(
  select: (chats: Chats) => Selected = (chats) => chats as Selected,
): Selected {
  const source = sourceOf(useStelisClient());
  return useSyncExternalStore(
    source.subscribe,
    selection(source.get, select),
    selection(() => empty, select),
  );
}
