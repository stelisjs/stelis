import {
  BOT_SESSION_RUN_TYPE,
  ChatOpened,
  projection,
  RunStarted,
  SendChatMessage,
} from "stelisjs/events";
import { stelisBot } from "../bots/stelis.ts";

export const chatId = "chat";

export const chatOpened = ChatOpened.create({ chatId, bot: stelisBot.id });

export const message = (content: string, threadId?: string) =>
  SendChatMessage.create({
    bot: stelisBot.id,
    chatId,
    content,
    ...(threadId === undefined ? {} : { threadId }),
  });

interface Sessions {
  conversations: string[];
  root: number[];
  threads: number[];
}

export const chatSessions = projection([RunStarted], {
  initial: (): Sessions => ({ conversations: [], root: [], threads: [] }),
  reduce: (state: Sessions, event): Sessions => {
    if (
      !RunStarted.is(event) ||
      event.payload.runType !== BOT_SESSION_RUN_TYPE
    ) {
      return state;
    }
    const { command, threadId } = event.payload.tags;
    const conversation = /--(?:resume|session-id) (\S+)/.exec(
      String(command),
    )?.[1];
    if (conversation === undefined) {
      return state;
    }
    const conversations = [...new Set([...state.conversations, conversation])];
    const kind = threadId === undefined ? "root" : "threads";
    return {
      ...state,
      conversations,
      [kind]: [...state[kind], conversations.indexOf(conversation)],
    };
  },
});
