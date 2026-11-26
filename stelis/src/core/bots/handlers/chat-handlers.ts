import { attachmentSchema } from "../definitions/attachment.js";
import type { ChatService } from "../services/chat-service.js";
import {
  defineHandler,
  stelisHost,
  type HandlerContext,
  type HandlerDef,
} from "../../runs/definitions/reaction.js";
import {
  CreateDynamicBot,
  OpenChat,
  PostBotMessage,
  PostSystemMessage,
  ResetChatSession,
  SendBotReply,
  SendChatMessage,
  StopChat,
  UpdateBotSettings,
  UpdateDynamicBot,
} from "../../system/commands/stelis-commands.js";

const attachmentsSchema = attachmentSchema.array();

function chatService(ctx: HandlerContext): ChatService {
  const { chats } = stelisHost(ctx);
  if (chats === undefined) {
    throw new Error("This process hosts no bots.");
  }
  return chats;
}

export const sendChatMessageHandler = defineHandler({
  trigger: SendChatMessage,
  handler: async (command, ctx) => {
    const { bot, content, attachments, threadId } = command.payload;
    const chats = chatService(ctx);
    const chatId =
      command.payload.chatId ??
      (threadId === undefined ? undefined : chats.chatOf(bot, threadId));
    if (chatId !== undefined && chats.get(chatId).bot !== bot) {
      throw new Error(`Chat "${chatId}" does not belong to bot "${bot}".`);
    }
    let files;
    if (attachments !== undefined) {
      const parsed = attachmentsSchema.safeParse(attachments);
      if (parsed.success) {
        files = parsed.data;
      } else {
        ctx.log(
          `${SendChatMessage.name} ${command.id} has invalid attachments; delivering text only.`,
        );
      }
    }
    if (chatId !== undefined) {
      const result = await chats.receive(chatId, content, {
        attachments: files,
        emit: ctx.emit,
        threadId,
      });
      return { chatId, ...result };
    }
    return await chats.receiveForBot(bot, content, files, ctx.emit);
  },
});

export const sendBotReplyHandler = defineHandler({
  trigger: SendBotReply,
  handler: (command, ctx) => chatService(ctx).deliverReply(command),
});

export const postBotMessageHandler = defineHandler({
  trigger: PostBotMessage,
  handler: ({ payload: { bot, content, chatId } }, ctx) =>
    chatService(ctx).post(bot, content, { chatId, emit: ctx.emit }),
});

export const postSystemMessageHandler = defineHandler({
  trigger: PostSystemMessage,
  handler: ({ payload: { chatId, content, threadId, data } }, ctx) =>
    chatService(ctx).postSystem(chatId, content, {
      threadId,
      data,
      emit: ctx.emit,
    }),
});

export const openChatHandler = defineHandler({
  trigger: OpenChat,
  handler: ({ payload: { bot } }, ctx) => chatService(ctx).open(bot, ctx.emit),
});

export const stopChatHandler = defineHandler({
  trigger: StopChat,
  handler: async ({ payload: { chatId, threadId } }, ctx) =>
    chatService(ctx).stopChat(chatId, threadId),
});

export const resetChatSessionHandler = defineHandler({
  trigger: ResetChatSession,
  handler: ({ payload: { chatId } }, ctx) =>
    chatService(ctx).resetSession(chatId, ctx.emit),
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

/** The process that runs the group listing these hosts the bots. */
export const chatHandlers: readonly HandlerDef[] = [
  sendChatMessageHandler,
  sendBotReplyHandler,
  postBotMessageHandler,
  postSystemMessageHandler,
  openChatHandler,
  stopChatHandler,
  resetChatSessionHandler,
  createDynamicBotHandler,
  updateDynamicBotHandler,
  updateBotSettingsHandler,
];

const chatCommands = new Set(chatHandlers.map((def) => def.trigger.name));

export function isChatCommand(name: string): boolean {
  return chatCommands.has(name);
}
