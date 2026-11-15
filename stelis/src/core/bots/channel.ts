import type { Envelope } from "../events/event.js";
import type { WarningHook } from "../runs/run-fold.js";
import {
  ChannelBotsAssigned,
  ChannelCreated,
  ChannelDeleted,
  ChannelMessageReceived,
  ChatMessageSent,
} from "../system/stelis-events.js";
import type { Attachment } from "./attachment.js";
import type { ChatMap } from "./chat-board.js";

export interface ChannelMessage {
  messageId: string;
  channelId: string;
  from: "user" | "bot";
  bot?: string;
  chatId?: string;
  content: string;
  notice?: "session-finished";
  runId?: string;
  at: string;
  attachments?: Attachment[];
}

export interface ChannelState {
  channelId: string;
  name: string;
  bots: readonly string[];
  createdAt: Date;
  createdPosition: number;
  messages: readonly ChannelMessage[];
}

export type ChannelMap = ReadonlyMap<string, ChannelState>;

const noop: WarningHook = () => {};

export function foldChannel(
  state: ChannelMap,
  event: Envelope,
  chats: ChatMap,
  warn: WarningHook = noop,
): ChannelMap {
  if (ChannelCreated.is(event)) {
    const { channelId, name, bots } = event.payload;
    if (state.has(channelId)) {
      warn(`Ignoring ${event.type} for existing channel "${channelId}".`);
      return state;
    }
    return replace(state, {
      channelId,
      name,
      bots,
      createdAt: event.timestamp,
      createdPosition: event.position,
      messages: [],
    });
  }

  if (ChannelBotsAssigned.is(event)) {
    const channel = known(state, event, event.payload.channelId, warn);
    return channel === undefined ? state : replace(state, { ...channel, bots: event.payload.bots });
  }

  if (ChannelDeleted.is(event)) {
    if (known(state, event, event.payload.channelId, warn) === undefined) {
      return state;
    }
    const next = new Map(state);
    next.delete(event.payload.channelId);
    return next;
  }

  if (ChannelMessageReceived.is(event)) {
    const { channelId, messageId, content, attachments } = event.payload;
    const channel = known(state, event, channelId, warn);
    if (channel === undefined) {
      return state;
    }
    return append(state, channel, {
      messageId,
      channelId,
      from: "user",
      content,
      ...(attachments ? { attachments } : {}),
      at: event.timestamp.toISOString(),
    });
  }

  if (ChatMessageSent.is(event)) {
    const { chatId, bot, messageId, content, notice, attachments } = event.payload;
    const channelId = chats.get(chatId)?.channelId;
    const channel = channelId === undefined ? undefined : state.get(channelId);
    if (channel === undefined) {
      return state;
    }
    return append(state, channel, {
      messageId,
      channelId: channel.channelId,
      from: "bot",
      bot,
      chatId,
      content,
      ...(notice ? { notice } : {}),
      ...(attachments ? { attachments } : {}),
      ...(event.runId ? { runId: event.runId } : {}),
      at: event.timestamp.toISOString(),
    });
  }

  return state;
}

function known(
  state: ChannelMap,
  event: Envelope,
  channelId: string,
  warn: WarningHook,
): ChannelState | undefined {
  const channel = state.get(channelId);
  if (channel === undefined) {
    warn(`Ignoring ${event.type} for unknown channel "${channelId}".`);
  }
  return channel;
}

function append(state: ChannelMap, channel: ChannelState, message: ChannelMessage): ChannelMap {
  return replace(state, { ...channel, messages: [...channel.messages, message] });
}

function replace(state: ChannelMap, channel: ChannelState): ChannelMap {
  const next = new Map(state);
  next.set(channel.channelId, channel);
  return next;
}
