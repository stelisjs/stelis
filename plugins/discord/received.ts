import type { HandlerContext } from "stelisjs";
import { MessageReceived, MissedMessagesReceived } from "./events.js";

export async function receivedIds(
  fold: HandlerContext["fold"],
  messageIds: readonly string[],
): Promise<Set<string>> {
  const wanted = new Set(messageIds);
  if (wanted.size === 0) return wanted;
  return await fold(
    (found, event) => {
      const ids = MessageReceived.is(event)
        ? [event.payload.messageId]
        : MissedMessagesReceived.is(event)
          ? event.payload.messages.map((message) => message.messageId)
          : [];
      for (const id of ids) if (wanted.has(id)) found.add(id);
      return found;
    },
    new Set<string>(),
    { types: [MessageReceived, MissedMessagesReceived] },
  );
}
