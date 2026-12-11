import { toolName } from "../definitions/bot.js";
import type { ChatService } from "../services/chat-service.js";
import {
  defineHandler,
  type QueryHandlerDef,
} from "../../runs/definitions/reaction.js";
import { botTriggerProjection } from "../projections/bot-triggers.js";
import { triggerEventView } from "../services/bot-triggers.js";
import { BotTriggerRefused } from "../errors/bot-errors.js";
import {
  ListBots,
  ListBotTriggers,
  ListBotTemplates,
  ListChannels,
  PreviewBot,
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
            tools: bot.mcpTools.map(toolName),
            ...service.botInstance(bot.id),
          })),
        };
      },
    }),
    defineHandler({
      trigger: ListBotTriggers,
      handler: async ({ payload: { bot } }, ctx) => {
        const events = chats().botTriggerEvents(bot);
        if (events === undefined) {
          throw new BotTriggerRefused(`Unknown bot "${bot}".`);
        }
        const triggers = await ctx.getState(botTriggerProjection);
        return {
          events: events.map(triggerEventView),
          triggers: triggers[bot] ?? [],
        };
      },
    }),
    defineHandler({
      trigger: ListBotTemplates,
      handler: async () => ({ templates: chats().botTemplates() }),
    }),
    defineHandler({
      trigger: PreviewBot,
      handler: async ({ payload }) => ({
        ...chats().previewBot(payload),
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
      handler: async ({ payload: { channelId, after, authorId } }) => ({
        channel: chats().get(channelId),
        messages: chats().messages(channelId, after, authorId),
      }),
    }),
  ];
}
