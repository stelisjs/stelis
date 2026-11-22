import type { Envelope } from "../../eventsourcing/definitions/event.js";
import type { WarningHook } from "../../runs/projections/run-fold.js";
import {
  ChatMessageReceived,
  ChatMessageSent,
  ChatOpened,
} from "../../system/events/stelis-events.js";
import type { ChatMessage } from "../definitions/bot.js";

export interface ChatState {
  chatId: string;
  bot: string;
  openedAt: Date;
  openedPosition: number;
  messages: readonly ChatMessage[];
}

export type ChatMap = ReadonlyMap<string, ChatState>;

const noop: WarningHook = () => {};

export function foldChat(
  state: ChatMap,
  event: Envelope,
  warn: WarningHook = noop,
): ChatMap {
  if (ChatOpened.is(event)) {
    const { chatId, bot } = event.payload;
    if (state.has(chatId)) {
      warn(`Ignoring ${event.type} for already-open chat "${chatId}".`);
      return state;
    }
    return replace(state, {
      chatId,
      bot,
      openedAt: event.timestamp,
      openedPosition: event.position,
      messages: [],
    });
  }

  if (ChatMessageReceived.is(event)) {
    const { chatId, messageId, threadId, content, attachments } = event.payload;
    return appendMessage(
      state,
      event,
      {
        messageId,
        chatId,
        ...(threadId ? { threadId } : {}),
        from: "user",
        content,
        ...(attachments ? { attachments } : {}),
        at: event.timestamp.toISOString(),
      },
      warn,
    );
  }

  if (ChatMessageSent.is(event)) {
    const { chatId, messageId, threadId, content, attachments } = event.payload;
    return appendMessage(
      state,
      event,
      {
        messageId,
        chatId,
        ...(threadId ? { threadId } : {}),
        from: "bot",
        content,
        ...(event.payload.notice ? { notice: event.payload.notice } : {}),
        ...(attachments ? { attachments } : {}),
        ...(event.runId ? { runId: event.runId } : {}),
        at: event.timestamp.toISOString(),
      },
      warn,
    );
  }

  return state;
}

export function conversation<T extends ChatMessage>(
  messages: readonly T[],
  threadId?: string,
): T[] {
  return messages.filter((message) =>
    threadId === undefined
      ? message.threadId === undefined
      : message.messageId === threadId || message.threadId === threadId,
  );
}

function appendMessage(
  state: ChatMap,
  event: Envelope,
  message: ChatMessage,
  warn: WarningHook,
): ChatMap {
  const chat = state.get(message.chatId);
  if (chat === undefined) {
    warn(`Ignoring ${event.type} for unknown chat "${message.chatId}".`);
    return state;
  }
  return replace(state, { ...chat, messages: [...chat.messages, message] });
}

function replace(state: ChatMap, chat: ChatState): ChatMap {
  const next = new Map(state);
  next.set(chat.chatId, chat);
  return next;
}
