import {
  BOT_SESSION_RUN_TYPE,
  ChatOpened,
  projection,
  RunStarted,
  SendChatMessage,
} from "stelisjs/events";
import { stelisBot, WORKTREE_INSTRUCTIONS } from "../bots/stelis.ts";
import { factory } from "../factory.config.ts";

export const chatId = "chat";

export const chatOpened = ChatOpened.create({ chatId, bot: stelisBot.id });

export const issueWorktree = `${factory.worktreeRoot}/1-add-a-log`;

export const message = (content: string, threadId?: string) =>
  SendChatMessage.create({
    bot: stelisBot.id,
    chatId,
    content,
    ...(threadId === undefined ? {} : { threadId }),
  });

interface ThreadSession {
  cwd: unknown;
  toldOfWorktree: boolean;
}

interface Sessions {
  conversations: string[];
  root: number[];
  threads: number[];
  threadSessions: ThreadSession[];
}

export const chatSessions = projection([RunStarted], {
  initial: (): Sessions => ({
    conversations: [],
    root: [],
    threads: [],
    threadSessions: [],
  }),
  reduce: (state: Sessions, event): Sessions => {
    if (
      !RunStarted.is(event) ||
      event.payload.runType !== BOT_SESSION_RUN_TYPE
    ) {
      return state;
    }
    const { command, threadId, cwd } = event.payload.tags;
    const conversation = /--(?:resume|session-id) (\S+)/.exec(
      String(command),
    )?.[1];
    if (conversation === undefined) {
      return state;
    }
    const conversations = [...new Set([...state.conversations, conversation])];
    const index = conversations.indexOf(conversation);
    if (threadId === undefined) {
      return { ...state, conversations, root: [...state.root, index] };
    }
    return {
      ...state,
      conversations,
      threads: [...state.threads, index],
      threadSessions: [
        ...state.threadSessions,
        {
          cwd,
          toldOfWorktree: String(command).includes(WORKTREE_INSTRUCTIONS),
        },
      ],
    };
  },
});
