import { defineHandler } from "stelisjs";
import type { API } from "@discordjs/core";
import { authenticate, type DiscordOptions } from "../options.js";
import { discordMessage, toTextPayload } from "../schemas.js";
import { SendMessage } from "../commands.js";
import { MessageSent } from "../events.js";

export function createSendMessageHandler(api: API, options: DiscordOptions) {
  return defineHandler({
    trigger: SendMessage,
    async handler({ payload }, { emit, signal }) {
      authenticate(api.rest, options);
      const response = await api.channels.createMessage(
        payload.channelId,
        {
          content: payload.content,
          allowed_mentions: { parse: [], replied_user: false },
          ...(payload.replyTo
            ? {
                message_reference: {
                  message_id: payload.replyTo,
                  fail_if_not_exists: false,
                },
              }
            : {}),
        },
        { signal },
      );
      const message = toTextPayload(discordMessage.parse(response));
      await emit(
        MessageSent.create({
          ...message,
          ...(payload.channelMessage
            ? { channelMessage: payload.channelMessage }
            : {}),
        }),
      );
      return message;
    },
  });
}
