import { toolName } from "../definitions/bot.js";
import type { ChatService } from "../services/chat-service.js";
import {
  defineHandler,
  type HandlerDef,
  type QueryHandlerDef,
} from "../../runs/definitions/reaction.js";
import {
  CreateDynamicBot,
  ListBots,
  ListChats,
  ListDynamicBotTemplates,
  OpenChat,
  PreviewDynamicBot,
  ReadChat,
  StopChat,
  UpdateBotSettings,
  UpdateDynamicBot,
} from "../../system/commands/stelis-commands.js";

export function chatHandlers(
  chats: () => ChatService,
  stelisUrl: () => string,
): (HandlerDef | QueryHandlerDef)[] {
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
      handler: async ({ payload: { chatId, after, from } }) => ({
        chat: chats().get(chatId),
        messages: chats().messages(chatId, after, from),
      }),
    }),
    defineHandler({
      trigger: CreateDynamicBot,
      handler: async ({ payload }, { emit }) => ({
        ...(await chats().createDynamicBot(payload, emit)),
      }),
    }),
    defineHandler({
      trigger: UpdateDynamicBot,
      handler: async ({ payload }, { emit }) => ({
        ...(await chats().updateDynamicBot(payload.id, payload, emit)),
      }),
    }),
    defineHandler({
      trigger: UpdateBotSettings,
      handler: async ({ payload: { bot, ...settings } }, { emit }) => ({
        ...(await chats().updateBotSettings(bot, settings, emit)),
      }),
    }),
    defineHandler({
      trigger: OpenChat,
      handler: ({ payload: { bot } }, { emit }) => chats().open(bot, emit),
    }),
    defineHandler({
      trigger: StopChat,
      handler: async ({ payload: { chatId } }) => chats().stopChat(chatId),
    }),
  ];
}
