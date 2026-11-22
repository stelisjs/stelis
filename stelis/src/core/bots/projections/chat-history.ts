import { z } from "zod";
import type { ChatMessage } from "../definitions/bot.js";
import { UnknownChatMessage } from "../errors/bot-errors.js";
import { conversation } from "./chat-fold.js";

export const DEFAULT_CHAT_HISTORY_LIMIT = 10;
export const MAX_CHAT_HISTORY_LIMIT = 100;

export const chatHistoryOptions = z.strictObject({
  thread: z.string().trim().min(1).optional(),
  before: z.string().trim().min(1).optional(),
  after: z.string().trim().min(1).optional(),
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_CHAT_HISTORY_LIMIT)
    .default(DEFAULT_CHAT_HISTORY_LIMIT),
  order: z.enum(["asc", "desc"]).default("desc"),
});

export type ChatHistoryOptions = z.input<typeof chatHistoryOptions>;

export interface ChatHistoryPage {
  messages: ChatMessage[];
  nextCursor?: string;
}

export function readChatHistory(
  all: readonly ChatMessage[],
  options: ChatHistoryOptions = {},
): ChatHistoryPage {
  const { thread, before, after, limit, order } =
    chatHistoryOptions.parse(options);
  if (
    thread !== undefined &&
    !all.some((message) => message.messageId === thread)
  ) {
    throw new UnknownChatMessage(thread);
  }
  const messages = conversation(all, thread);
  const position = (id: string): number => {
    const index = messages.findIndex((message) => message.messageId === id);
    if (index < 0) {
      throw new UnknownChatMessage(id);
    }
    return index;
  };
  const start = after === undefined ? 0 : position(after) + 1;
  const end = before === undefined ? messages.length : position(before);
  if (start >= end) {
    return { messages: [] };
  }

  const page =
    order === "desc"
      ? messages.slice(Math.max(start, end - limit), end).reverse()
      : messages.slice(start, Math.min(end, start + limit));
  return {
    messages: page,
    ...(end - start > limit
      ? { nextCursor: page[page.length - 1]!.messageId }
      : {}),
  };
}
