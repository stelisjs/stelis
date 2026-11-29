import {
  BOT_SESSION_RUN_TYPE,
  projection,
  RunStarted,
  SendChannelMessage,
} from "stelisjs/events";
import { projectManager } from "../bots/projectManager.ts";
import { issuesChannel } from "../channels/issues.ts";
import { factory } from "../factory.config.ts";

export const channelId = issuesChannel.id;

export const issueWorktree = `${factory.worktreeRoot}/1-add-a-log`;

export const message = (content: string, threadId?: string) =>
  SendChannelMessage.create({
    channelId,
    content,
    ...(threadId === undefined ? {} : { threadId }),
  });

interface Sessions {
  conversations: string[];
  root: number[];
  threads: number[];
  threadCwds: unknown[];
}

export const chatSessions = projection([RunStarted], {
  initial: (): Sessions => ({
    conversations: [],
    root: [],
    threads: [],
    threadCwds: [],
  }),
  reduce: (state: Sessions, event): Sessions => {
    if (
      !RunStarted.is(event) ||
      event.payload.runType !== BOT_SESSION_RUN_TYPE ||
      event.payload.tags["bot"] !== projectManager.id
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
      threadCwds: [...state.threadCwds, cwd],
    };
  },
});
