import { projection } from "stelisjs";
import { MessageSent } from "./events.js";

export interface Thread {
  bot: string;
  chatId: string;
  threadId: string;
}

export const postedMessages = projection([MessageSent], {
  initial: () => ({
    postOf: new Map<string, string>(),
    threadOf: new Map<string, Thread>(),
  }),
  reduce: (posted, event) => {
    if (!MessageSent.is(event) || event.payload.chatMessage === undefined) {
      return posted;
    }
    const { chatMessage, messageId } = event.payload;
    posted.postOf.set(chatMessage.messageId, messageId);
    posted.threadOf.set(messageId, {
      bot: chatMessage.bot,
      chatId: chatMessage.chatId,
      threadId: chatMessage.threadId ?? chatMessage.messageId,
    });
    return posted;
  },
});
