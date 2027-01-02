import { attachmentSchema } from "../definitions/attachment.js";
import type { ChatService } from "../services/chat-service.js";
import {
  defineHandler,
  stelisHost,
  type HandlerContext,
  type HandlerDef,
} from "../../runs/definitions/reaction.js";
import {
  CreateBot,
  CreateChannel,
  ForwardMessages,
  OpenChannel,
  PostBotMessage,
  PostSystemMessage,
  ResetChannelSession,
  SendBotReply,
  SendChannelMessage,
  SetChannelTopic,
  SetSubscription,
  SetThreadStatus,
  OpenThread,
  StopChannel,
  UpdateBot,
  WorkInThread,
  WriteBotProfile,
  SetBotTrigger,
  RemoveBotTrigger,
} from "../../system/commands/stelis-commands.js";
import { botTriggerProjection } from "../projections/bot-triggers.js";
import { removeBotTrigger, setBotTrigger } from "../services/bot-triggers.js";
import { BotTriggerRefused } from "../errors/bot-errors.js";

const attachmentsSchema = attachmentSchema.array();

function chatService(ctx: HandlerContext): ChatService {
  const { chats } = stelisHost(ctx);
  if (chats === undefined) {
    throw new Error("This process hosts no bots.");
  }
  return chats;
}

export const sendChannelMessageHandler = defineHandler({
  trigger: SendChannelMessage,
  handler: async (command, ctx) => {
    const { bot, content, attachments, replyTo } = command.payload;
    const chats = chatService(ctx);
    const channelId =
      command.payload.channelId ??
      (replyTo === undefined ? undefined : chats.channelOf(replyTo));
    let files;
    if (attachments !== undefined) {
      const parsed = attachmentsSchema.safeParse(attachments);
      if (parsed.success) {
        files = parsed.data;
      } else {
        ctx.log(
          `${SendChannelMessage.name} ${command.id} has invalid attachments; delivering text only.`,
        );
      }
    }
    if (channelId !== undefined) {
      const result = await chats.receive(channelId, content, {
        attachments: files,
        emit: ctx.emit,
        replyTo,
      });
      return { channelId, ...result };
    }
    if (bot === undefined) {
      throw new Error(
        `${SendChannelMessage.name} needs a channelId, a replyTo or a bot.`,
      );
    }
    return await chats.receiveForBot(bot, content, {
      attachments: files,
      emit: ctx.emit,
    });
  },
});

export const sendBotReplyHandler = defineHandler({
  trigger: SendBotReply,
  handler: (command, ctx) => chatService(ctx).deliverReply(command),
});

export const postBotMessageHandler = defineHandler({
  trigger: PostBotMessage,
  handler: ({ payload: { bot, content, channelId, data } }, ctx) =>
    chatService(ctx).post(bot, content, { channelId, data, emit: ctx.emit }),
});

export const postSystemMessageHandler = defineHandler({
  trigger: PostSystemMessage,
  handler: async (
    { payload: { channelId, bot, content, mentions, data } },
    ctx,
  ) => {
    const chats = chatService(ctx);
    const options = { mentions, data, emit: ctx.emit };
    if (channelId !== undefined) {
      return await chats.postSystem(channelId, content, options);
    }
    if (bot === undefined) {
      throw new Error(`${PostSystemMessage.name} needs a channelId or a bot.`);
    }
    return await chats.postSystemForBot(bot, content, options);
  },
});

export const openChannelHandler = defineHandler({
  trigger: OpenChannel,
  handler: ({ payload: { bot } }, ctx) => chatService(ctx).open(bot, ctx.emit),
});

export const createChannelHandler = defineHandler({
  trigger: CreateChannel,
  handler: ({ payload }, ctx) =>
    chatService(ctx).createChannel(payload.name, payload.bots, ctx.emit, {
      ...(payload.channelId === undefined
        ? {}
        : { channelId: payload.channelId }),
      ...(payload.public ? { public: true } : {}),
      ...(payload.topic ? { topic: payload.topic } : {}),
    }),
});

export const setChannelTopicHandler = defineHandler({
  trigger: SetChannelTopic,
  handler: ({ payload: { channelId, topic } }, ctx) =>
    chatService(ctx).setChannelTopic(channelId, topic, ctx.emit),
});

export const openThreadHandler = defineHandler({
  trigger: OpenThread,
  handler: ({ runId, payload }, ctx) =>
    chatService(ctx).openThread(runId, payload, ctx.emit),
});

export const workInThreadHandler = defineHandler({
  trigger: WorkInThread,
  handler: ({ id, payload }, ctx) =>
    chatService(ctx).workInThread(id, payload, ctx.emit),
});

export const forwardMessagesHandler = defineHandler({
  trigger: ForwardMessages,
  handler: ({ payload }, ctx) =>
    chatService(ctx).forwardMessages(payload, ctx.bot, ctx.emit),
});

export const setThreadStatusHandler = defineHandler({
  trigger: SetThreadStatus,
  handler: ({ runId, payload }, ctx) =>
    chatService(ctx).setThreadStatus(
      payload,
      { bot: ctx.bot, runId },
      ctx.emit,
    ),
});

export const setSubscriptionHandler = defineHandler({
  trigger: SetSubscription,
  handler: ({ payload }, ctx) =>
    chatService(ctx).setSubscription(payload, ctx.bot, ctx.emit),
});

export const stopChannelHandler = defineHandler({
  trigger: StopChannel,
  handler: async ({ payload: { channelId } }, ctx) =>
    chatService(ctx).stopChannel(channelId),
});

export const resetChannelSessionHandler = defineHandler({
  trigger: ResetChannelSession,
  handler: ({ payload: { channelId } }, ctx) =>
    chatService(ctx).resetSession(channelId, ctx.emit),
});

export const createBotHandler = defineHandler({
  trigger: CreateBot,
  handler: async ({ payload }, ctx) => ({
    ...(await chatService(ctx).createBot(payload, ctx)),
  }),
});

export const updateBotHandler = defineHandler({
  trigger: UpdateBot,
  handler: async ({ payload }, ctx) => ({
    ...(await chatService(ctx).updateBot(payload.id, payload, ctx.emit)),
  }),
});

export const writeBotProfileHandler = defineHandler({
  trigger: WriteBotProfile,
  handler: async ({ runId, payload: { profile } }, ctx) => {
    await chatService(ctx).writeBotProfile(runId, profile, ctx.emit);
  },
});

export const setBotTriggerHandler = defineHandler({
  trigger: SetBotTrigger,
  handler: async ({ payload }, ctx) => {
    const events =
      ctx.bot === undefined
        ? undefined
        : chatService(ctx).botTriggerEvents(ctx.bot);
    if (ctx.bot === undefined || events === undefined) {
      throw new BotTriggerRefused(
        "Only a bot's session sets that bot's triggers.",
      );
    }
    await setBotTrigger(ctx.bot, events, payload, ctx.emit);
  },
});

export const removeBotTriggerHandler = defineHandler({
  trigger: RemoveBotTrigger,
  handler: async ({ payload: { bot, name } }, ctx) => {
    if (ctx.bot !== undefined && ctx.bot !== bot) {
      throw new BotTriggerRefused("A bot removes only its own triggers.");
    }
    const triggers = await ctx.getState(botTriggerProjection);
    await removeBotTrigger(bot, name, triggers[bot] ?? [], ctx.emit);
  },
});

/** The process that runs the group listing these hosts the bots. */
export const channelHandlers: readonly HandlerDef[] = [
  sendChannelMessageHandler,
  sendBotReplyHandler,
  postBotMessageHandler,
  postSystemMessageHandler,
  openChannelHandler,
  createChannelHandler,
  setChannelTopicHandler,
  openThreadHandler,
  workInThreadHandler,
  forwardMessagesHandler,
  setThreadStatusHandler,
  setSubscriptionHandler,
  stopChannelHandler,
  resetChannelSessionHandler,
  createBotHandler,
  updateBotHandler,
  writeBotProfileHandler,
  setBotTriggerHandler,
  removeBotTriggerHandler,
];

const chatCommands = new Set(channelHandlers.map((def) => def.trigger.name));

export function isChatCommand(name: string): boolean {
  return chatCommands.has(name);
}
