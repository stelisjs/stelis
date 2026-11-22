import { defineHandler } from "stelisjs";
import type { API } from "@discordjs/core";
import { authenticate, type DiscordOptions } from "../options.js";
import { fetchChannelMessages } from "../channel-messages.js";
import { FetchMessages, ImportMessage } from "../commands.js";

export function createFetchMessagesHandler(api: API, options: DiscordOptions) {
  return defineHandler({
    trigger: FetchMessages,
    async handler({ payload }, context) {
      const { signal } = context;
      authenticate(api.rest, options);
      const messages = await fetchChannelMessages(
        api,
        payload.channelId,
        { limit: payload.limit, after: payload.after },
        signal,
      );
      for (const message of messages) {
        const outcome = await context.sendCommand(
          ImportMessage.create(message),
        );
        if (outcome.status !== "done") {
          throw new Error(
            outcome.reason ?? `Discord message import ${outcome.status}.`,
          );
        }
      }
    },
  });
}
