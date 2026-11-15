import { parseAttachments } from "./attachment.js";
import type { ChatService } from "./chat-service.js";
import { defineHandler, type HandlerDef } from "../runs/reaction.js";
import { SendChatMessage, SendBotReply } from "../system/stelis-events.js";

export function sendChatMessageHandler(
  chats: () => Pick<ChatService, "receiveForBot" | "receive" | "get">,
  warn: (message: string) => void = () => {},
): HandlerDef {
  return defineHandler({
    trigger: SendChatMessage,
    handler: async (command) => {
      const { bot, content, chatId } = command.payload;
      const service = chats();
      if (chatId !== undefined && service.get(chatId).bot !== bot) {
        throw new Error(`Chat "${chatId}" does not belong to bot "${bot}".`);
      }
      const files = parseAttachments(command, warn);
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
