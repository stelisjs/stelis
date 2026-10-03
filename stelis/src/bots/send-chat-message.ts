// The handler behind `stelis.SendChatMessage`: the command becomes a message on
// the bot's latest chat, so the chain reads command → `stelis.ChatOpened` /
// `stelis.ChatMessageReceived`.

import { attachmentSchema } from "./attachment.js";
import type { ChatService } from "./chat-service.js";
import { defineHandler, type HandlerDef } from "../tasks/workflow.js";
import { SendChatMessage } from "../stelisEvents.js";

const attachmentsSchema = attachmentSchema.array();

export function sendChatMessageHandler(
  chats: () => Pick<ChatService, "receiveForBot">,
  warn: (message: string) => void = () => {},
): HandlerDef {
  return defineHandler({
    trigger: SendChatMessage,
    handler: async (command) => {
      const { bot, content, attachments } = command.payload;
      let files;
      if (attachments !== undefined) {
        const parsed = attachmentsSchema.safeParse(attachments);
        if (parsed.success) files = parsed.data;
        else
          warn(
            `${SendChatMessage.name} ${command.id} has invalid attachments; delivering text only.`,
          );
      }
      return await chats().receiveForBot(bot, content, command.id, files);
    },
  });
}
