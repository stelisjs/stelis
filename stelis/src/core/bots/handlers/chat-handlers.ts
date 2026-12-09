import { attachmentSchema } from "../definitions/attachment.js";
import type { ChatService } from "../services/chat-service.js";
import {
  defineHandler,
  stelisHost,
  type HandlerContext,
  type HandlerDef,
} from "../../runs/definitions/reaction.js";
import {
  CreateChannel,
  CreateDynamicBot,
  OpenChannel,
  PostBotMessage,
  PostSystemMessage,
  ResetChannelSession,
  SendBotReply,
  SendChannelMessage,
  SetThreadDirectory,
  StopChannel,
  UpdateBotSettings,
  UpdateDynamicBot,
  WriteBotProfile,
} from "../../system/commands/stelis-commands.js";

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
    const { bot, content, attachments, threadId } = command.payload;
    const chats = chatService(ctx);
    const channelId =
      command.payload.channelId ??
      (threadId === undefined ? undefined : chats.channelOf(threadId));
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
        threadId,
      });
      return { channelId, ...result };
    }
    if (bot === undefined) {
      throw new Error(
        `${SendChannelMessage.name} needs a channelId, a threadId or a bot.`,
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
  handler: ({ payload: { bot, content, channelId, threadId } }, ctx) =>
    chatService(ctx).post(bot, content, {
      channelId,
      threadId,
      emit: ctx.emit,
    }),
});

export const postSystemMessageHandler = defineHandler({
  trigger: PostSystemMessage,
  handler: async (
    { payload: { channelId, bot, content, threadId, mentions, data } },
    ctx,
  ) => {
    const chats = chatService(ctx);
    const options = { threadId, mentions, data, emit: ctx.emit };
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
  handler: ({ payload: { name, bots } }, ctx) =>
    chatService(ctx).createChannel(name, bots, ctx.emit),
});

export const stopChannelHandler = defineHandler({
  trigger: StopChannel,
  handler: async ({ payload: { channelId, threadId } }, ctx) =>
    chatService(ctx).stopChannel(channelId, threadId),
});

export const resetChannelSessionHandler = defineHandler({
  trigger: ResetChannelSession,
  handler: ({ payload: { channelId, threadId } }, ctx) =>
    chatService(ctx).resetSession(channelId, threadId, ctx.emit),
});

export const setThreadDirectoryHandler = defineHandler({
  trigger: SetThreadDirectory,
  handler: async ({ payload: { channelId, threadId, cwd } }, ctx) => {
    await chatService(ctx).setThreadDirectory(
      channelId,
      threadId,
      cwd,
      ctx.emit,
    );
  },
});

export const createDynamicBotHandler = defineHandler({
  trigger: CreateDynamicBot,
  handler: async ({ payload }, ctx) => ({
    ...(await chatService(ctx).createDynamicBot(payload, ctx.emit)),
  }),
});

export const updateDynamicBotHandler = defineHandler({
  trigger: UpdateDynamicBot,
  handler: async ({ payload }, ctx) => ({
    ...(await chatService(ctx).updateDynamicBot(payload.id, payload, ctx.emit)),
  }),
});

export const updateBotSettingsHandler = defineHandler({
  trigger: UpdateBotSettings,
  handler: async ({ payload: { bot, ...settings } }, ctx) => ({
    ...(await chatService(ctx).updateBotSettings(bot, settings, ctx.emit)),
  }),
});

export const writeBotProfileHandler = defineHandler({
  trigger: WriteBotProfile,
  handler: async ({ runId, payload: { profile } }, ctx) => {
    await chatService(ctx).writeBotProfile(runId, profile, ctx.emit);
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
  stopChannelHandler,
  resetChannelSessionHandler,
  setThreadDirectoryHandler,
  createDynamicBotHandler,
  updateDynamicBotHandler,
  updateBotSettingsHandler,
  writeBotProfileHandler,
];

const chatCommands = new Set(channelHandlers.map((def) => def.trigger.name));

export function isChatCommand(name: string): boolean {
  return chatCommands.has(name);
}
