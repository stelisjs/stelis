import { toolName } from "../definitions/bot.js";
import type { ChatService } from "../services/chat-service.js";
import {
  defineHandler,
  type QueryHandlerDef,
} from "../../runs/definitions/reaction.js";
import {
  ListBots,
  ListChannels,
  ListDynamicBotTemplates,
  PreviewDynamicBot,
  ReadChannel,
} from "../../system/commands/stelis-commands.js";

export function chatQueryHandlers(chats: () => ChatService): QueryHandlerDef[] {
  return [
    defineHandler({
      trigger: ListBots,
      handler: async () => {
        const service = chats();
        return {
          bots: service.bots().map((bot) => ({
            id: bot.id,
            name: bot.name,
            ...(bot.description === undefined
              ? {}
              : { description: bot.description }),
            ...(bot.avatar === undefined ? {} : { avatar: bot.avatar }),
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
        ...chats().previewDynamicBot(payload),
      }),
    }),
    defineHandler({
      trigger: ListChannels,
      handler: async ({ payload: { bot } }) => ({
        channels: chats().list(bot),
      }),
    }),
    defineHandler({
      trigger: ReadChannel,
      handler: async ({
        payload: { channelId, threadId, after, authorId },
      }) => ({
        channel: chats().get(channelId, threadId),
        messages: chats().messages(channelId, after, authorId, threadId),
      }),
    }),
  ];
}
