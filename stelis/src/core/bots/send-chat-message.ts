import { attachmentSchema } from "./attachment.js";
import type { ChatService } from "./chat-service.js";
import { defineHandler, type HandlerDef } from "../runs/reaction.js";
import { SendChatMessage, SendBotReply } from "../system/stelis-events.js";

const attachmentsSchema = attachmentSchema.array();

export function sendChatMessageHandler(
  chats: () => Pick<ChatService, "receiveForBot" | "receive" | "get">,
  warn: (message: string) => void = () => {},
): HandlerDef {
  return defineHandler({
    trigger: SendChatMessage,
    handler: async (command) => {
      const { bot, content, attachments, chatId } = command.payload;
      const service = chats();
      if (chatId !== undefined && service.get(chatId).bot !== bot) {
        throw new Error(`Chat "${chatId}" does not belong to bot "${bot}".`);
      }
      let files;
      if (attachments !== undefined) {
        const parsed = attachmentsSchema.safeParse(attachments);
        if (parsed.success) {
          files = parsed.data;
        } else {
          warn(
            `${SendChatMessage.name} ${command.id} has invalid attachments; delivering text only.`,
          );
        }
      }
      if (chatId !== undefined) {
        const result = await service.receive(chatId, content, command.id, files);
        return { chatId, ...result };
      }
      return await service.receiveForBot(bot, content, command.id, files);
    },
  });
}

export function sendBotReplyHandler(chats: () => Pick<ChatService, "deliverReply">): HandlerDef {
  return defineHandler({
    trigger: SendBotReply,
    handler: (command) => chats().deliverReply(command),
  });
}
