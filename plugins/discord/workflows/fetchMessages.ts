import { defineWorkflow } from "stelisjs";
import type { API } from "@discordjs/core";
import { authenticate, type DiscordOptions } from "../options.js";
import { fetchChannelMessages } from "../channel-messages.js";
import { FetchMessages, ImportMessage } from "../commands.js";

export function createFetchMessagesWorkflow(api: API, options: DiscordOptions) {
  return defineWorkflow({
    name: "discord.fetchMessages",
    trigger: FetchMessages,
    async handler({ payload }, context) {
      const { signal } = context;
      await authenticate(api.rest, options, context.fold);
      const messages = await fetchChannelMessages(
        api,
        payload.channelId,
        { limit: payload.limit, after: payload.after },
        signal,
      );
      let received = 0;
      const failedMessageIds: string[] = [];
      for (const message of messages) {
        const outcome = await context.send(ImportMessage.create(message), { await: true });
        if (outcome.status !== "done") {
          throw new Error(outcome.reason ?? `Discord message import ${outcome.status}.`);
        }
        if (outcome.result?.received === true) received++;
        if (outcome.result?.failed === true) failedMessageIds.push(message.messageId);
      }
      return {
        received,
        failedMessageIds,
        fetched: messages.length,
        lastMessageId: messages.at(-1)?.messageId ?? payload.after ?? null,
      };
    },
  });
}
