import { parseAttachments } from "./attachment.js";
import type { ChatService } from "./chat-service.js";
import { defineHandler, type HandlerDef, type QueryHandlerDef } from "../runs/reaction.js";
import {
  AssignChannelBots,
  CreateChannel,
  DeleteChannel,
  ListChannels,
  ReadChannel,
  SendChannelMessage,
} from "../system/stelis-events.js";

export function channelHandlers(
  chats: () => Pick<
    ChatService,
    | "createChannel"
    | "assignChannelBots"
    | "deleteChannel"
    | "sendToChannel"
    | "channels"
    | "channel"
    | "channelMessages"
  >,
  warn: (message: string) => void = () => {},
): (HandlerDef | QueryHandlerDef)[] {
  return [
    defineHandler({
      trigger: CreateChannel,
      handler: ({ payload }, { emit }) => chats().createChannel(payload, emit),
    }),
    defineHandler({
      trigger: AssignChannelBots,
      handler: ({ payload }, { emit }) => chats().assignChannelBots(payload, emit),
    }),
    defineHandler({
      trigger: DeleteChannel,
      handler: ({ payload }, { emit }) => chats().deleteChannel(payload, emit),
    }),
    defineHandler({
      trigger: SendChannelMessage,
      handler: (command, { emit }) =>
        chats().sendToChannel(
          command.payload.channelId,
          command.payload.content,
          emit,
          command.id,
          parseAttachments(command, warn),
        ),
    }),
    defineHandler({
      trigger: ListChannels,
      handler: async () => ({ channels: chats().channels() }),
    }),
    defineHandler({
      trigger: ReadChannel,
      handler: async ({ payload: { channelId, after } }) => ({
        ...chats().channel(channelId),
        messages: chats().channelMessages(channelId, after),
      }),
    }),
  ];
}
