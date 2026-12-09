import { projection } from "stelisjs";
import { MessageSent } from "./events.js";

export interface PostedMessage {
  channelId: string;
  messageId: string;
}

export const postedMessages = projection([MessageSent], {
  initial: () => new Map<string, PostedMessage>(),
  reduce: (posted, event) => {
    if (!MessageSent.is(event) || event.payload.channelMessage === undefined) {
      return posted;
    }
    const { channelMessage, messageId } = event.payload;
    posted.set(messageId, {
      channelId: channelMessage.channelId,
      messageId: channelMessage.messageId,
    });
    return posted;
  },
});
