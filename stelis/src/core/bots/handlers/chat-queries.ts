import { toolName } from "../definitions/bot.js";
import type { ChatService } from "../services/chat-service.js";
import {
  defineHandler,
  type QueryHandlerDef,
} from "../../runs/definitions/reaction.js";
import {
  ListBots,
  ListChats,
  ListDynamicBotTemplates,
  PreviewDynamicBot,
  ReadChat,
} from "../../system/commands/stelis-commands.js";

export function chatQueryHandlers(
  chats: () => ChatService,
  stelisUrl: () => string,
): QueryHandlerDef[] {
  return [
    defineHandler({
      trigger: ListBots,
      handler: async () => {
        const service = chats();
        return {
          bots: service.bots().map((bot) => ({
            id: bot.id,
            name: bot.name,
            tools: bot.mcpTools.map(toolName),
            ...service.dynamicBotInstance(bot.id),
            settings: service.botSettings(bot.id),
          })),
        };
      },
    }),
    defineHandler({
      trigger: ListDynamicBotTemplates,
      handler: async () => ({ templates: chats().dynamicBotTemplates() }),
    }),
    defineHandler({
      trigger: PreviewDynamicBot,
      handler: async ({ payload }) => ({
        ...(await chats().previewDynamicBot(payload, stelisUrl())),
      }),
    }),
    defineHandler({
      trigger: ListChats,
      handler: async ({ payload: { bot } }) => ({ chats: chats().list(bot) }),
    }),
    defineHandler({
      trigger: ReadChat,
      handler: async ({ payload: { chatId, threadId, after, from } }) => ({
        chat: chats().get(chatId, threadId),
        messages: chats().messages(chatId, after, from, threadId),
      }),
    }),
  ];
}
