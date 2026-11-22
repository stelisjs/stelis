import { projection, type Envelope } from "stelisjs";
import { MessageReceived, MissedMessagesReceived } from "./events.js";

function recorded(event: Envelope): { channelId: string; messageId: string }[] {
  if (MessageReceived.is(event)) {
    return [event.payload];
  }
  if (MissedMessagesReceived.is(event)) {
    return event.payload.messages;
  }
  return [];
}

export const recordedMessageIds = projection(
  [MessageReceived, MissedMessagesReceived],
  {
    initial: () => new Set<string>(),
    reduce: (ids, event) => {
      for (const { messageId } of recorded(event)) {
        ids.add(messageId);
      }
      return ids;
    },
  },
);

export const latestMessageIds = projection(
  [MessageReceived, MissedMessagesReceived],
  {
    initial: () => new Map<string, string>(),
    reduce: (latest, event) => {
      for (const { channelId, messageId } of recorded(event)) {
        const newest = latest.get(channelId);
        if (newest === undefined || BigInt(messageId) > BigInt(newest)) {
          latest.set(channelId, messageId);
        }
      }
      return latest;
    },
  },
);
