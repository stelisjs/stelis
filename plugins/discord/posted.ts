import { projection } from "stelisjs";
import { MessageSent } from "./events.js";

export interface Thread {
  bot: string;
  channelId: string;
  threadId: string;
}

export const postedMessages = projection([MessageSent], {
  initial: () => ({
    postOf: new Map<string, string>(),
    threadOf: new Map<string, Thread>(),
  }),
  reduce: (posted, event) => {
    if (!MessageSent.is(event) || event.payload.channelMessage === undefined) {
      return posted;
    }
    const { channelMessage, messageId } = event.payload;
    posted.postOf.set(channelMessage.messageId, messageId);
    posted.threadOf.set(messageId, {
      bot: channelMessage.bot,
      channelId: channelMessage.channelId,
      threadId: channelMessage.threadId ?? channelMessage.messageId,
    });
    return posted;
  },
});
