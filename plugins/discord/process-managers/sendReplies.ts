import { ChatMessageSent, defineProcessManager } from "stelisjs";
import { SendMessage } from "../commands.js";
import { savedRouting } from "../options.js";
import { postedMessages } from "../posted.js";

const DISCORD_MESSAGE_LIMIT = 2000;

export function createReplySender() {
  return defineProcessManager({
    trigger: ChatMessageSent,
    async handler({ payload }, context) {
      const { bot, replyChannelId } = await context.getState(savedRouting);
      if (!replyChannelId || payload.bot !== bot) {
        return;
      }
      if (!payload.content || payload.content.length > DISCORD_MESSAGE_LIMIT) {
        context.log(
          `Not posted to Discord: the message has ${payload.content.length} characters, and Discord accepts 1 to ${DISCORD_MESSAGE_LIMIT}.`,
        );
        return;
      }
      const { postOf } = await context.getState(postedMessages);
      const { chatId, messageId, threadId } = payload;
      const replyTo = threadId === undefined ? undefined : postOf.get(threadId);
      const outcome = await context.sendCommand(
        SendMessage.create({
          channelId: replyChannelId,
          content: payload.content,
          chatMessage: {
            bot: payload.bot,
            chatId,
            messageId,
            ...(threadId ? { threadId } : {}),
          },
          ...(replyTo ? { replyTo } : {}),
        }),
      );
      if (outcome.status !== "done") {
        context.log(
          `Discord reply ${outcome.status}: ${outcome.reason ?? "no reason given"}`,
        );
      }
    },
  });
}
