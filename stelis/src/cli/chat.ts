import { createInterface } from "node:readline";
import type { ChatMessage } from "../core/bots/definitions/bot.js";
import type { ChatSummary } from "../core/bots/services/chat-service.js";
import {
  ListChats,
  OpenChat,
  ReadChat,
  SendChatMessage,
  StopChat,
} from "../core/system/commands/stelis-commands.js";
import { formatRows } from "./run-format.js";
import { CliError, query, request, resolveBaseUrl, send } from "./shared.js";

export interface ChatOptions {
  chat?: string;
  stop?: boolean;
  server?: string;
}

export interface ChatsOptions {
  bot?: string;
  server?: string;
}

const USAGE = "stelis chat <bot> [--chat <id>] [--stop]";

type WaitResult =
  | { message: ChatMessage }
  | { status: "idle" | "running"; running?: string }
  | { pending: true };

export async function chat(
  bot: string | undefined,
  options: ChatOptions = {},
): Promise<void> {
  const baseUrl = await resolveBaseUrl(options.server);

  if (options.stop) {
    if (options.chat === undefined) {
      throw new CliError("`--stop` needs the chat: --chat <id>.");
    }
    await stopChat(baseUrl, options.chat);
    return;
  }

  const chatId = options.chat ?? (await openChat(baseUrl, bot));
  const { chat: summary, messages } = await readChat(baseUrl, chatId);
  for (const message of messages) {
    console.log(formatMessage(message));
  }
  console.log(
    `[${summary.status}${summary.queued > 0 ? `, ${summary.queued} queued` : ""}]`,
  );
  const lastPrinted = messages.at(-1)?.messageId ?? summary.lastMessageId;

  const controller = new AbortController();
  const stdin = createInterface({ input: process.stdin });
  stdin.on("close", () => controller.abort());
  process.once("SIGINT", () => controller.abort());

  const follow = followChat(
    baseUrl,
    chatId,
    { ...summary, lastMessageId: lastPrinted },
    controller.signal,
  );
  for await (const line of stdin) {
    if (controller.signal.aborted) {
      break;
    }
    if (line.trim() === "") {
      continue;
    }
    await send(
      baseUrl,
      SendChatMessage.create({ bot: summary.bot, chatId, content: line }),
    );
  }
  controller.abort();
  await follow;
}

async function stopChat(baseUrl: string, chatId: string): Promise<void> {
  const { stopped } = await send(baseUrl, StopChat.create({ chatId }));
  console.log(
    stopped
      ? `stopped the running session of ${chatId}`
      : `${chatId} has no running session`,
  );
}

async function openChat(
  baseUrl: string,
  bot: string | undefined,
): Promise<string> {
  const name = bot?.trim();
  if (name === undefined || name === "") {
    throw new CliError(`Usage: ${USAGE}`);
  }
  const { chatId } = await send(baseUrl, OpenChat.create({ bot: name }));
  console.log(
    `chat ${chatId} with ${name}. Continue it later with \`stelis chat ${name} --chat ${chatId}\`.`,
  );
  return chatId;
}

async function followChat(
  baseUrl: string,
  chatId: string,
  summary: ChatSummary,
  signal: AbortSignal,
): Promise<void> {
  let after = summary.lastMessageId;
  let status = summary.status;
  while (!signal.aborted) {
    const result = await waitForChat(baseUrl, chatId, status, after, signal);
    if (result === undefined || "pending" in result) {
      continue;
    }
    if ("message" in result) {
      after = result.message.messageId;
      console.log(formatMessage(result.message));
    } else {
      status = result.status;
      console.log(
        `[session ${status === "running" ? `started: ${result.running}` : "ended"}]`,
      );
    }
  }
}

async function waitForChat(
  baseUrl: string,
  chatId: string,
  status: string,
  after: string | undefined,
  signal: AbortSignal,
): Promise<WaitResult | undefined> {
  const params = new URLSearchParams({ from: "bot", status });
  if (after !== undefined) {
    params.set("after", after);
  }
  try {
    return await request<WaitResult>(
      baseUrl,
      `/api/chats/${encodeURIComponent(chatId)}/wait?${params.toString()}`,
      { signal },
    );
  } catch (err) {
    if (signal.aborted) {
      return undefined;
    }
    throw err;
  }
}

export async function chatHistory(
  chatId: string | undefined,
  options: { server?: string; thread?: string } = {},
): Promise<void> {
  const id = chatId?.trim();
  if (id === undefined || id === "") {
    throw new CliError(
      "Usage: stelis chat history <chat-id> [--thread <message-id>]",
    );
  }
  const baseUrl = await resolveBaseUrl(options.server);
  const { messages } = await readChat(baseUrl, id, options.thread);
  if (messages.length === 0) {
    console.log("no messages yet.");
    return;
  }
  for (const message of messages) {
    console.log(formatMessage(message));
  }
}

async function readChat(
  baseUrl: string,
  chatId: string,
  threadId?: string,
): Promise<{ chat: ChatSummary; messages: ChatMessage[] }> {
  return await query(
    baseUrl,
    ReadChat.create({ chatId, ...(threadId ? { threadId } : {}) }),
  );
}

export async function chats(options: ChatsOptions = {}): Promise<void> {
  const baseUrl = await resolveBaseUrl(options.server);
  const { chats: list } = await query<{ chats: ChatSummary[] }>(
    baseUrl,
    ListChats.create({ bot: options.bot }),
  );
  if (list.length === 0) {
    console.log("no chats.");
    return;
  }
  for (const line of formatRows([
    ["CHAT", "BOT", "STATUS", "MESSAGES"],
    ...list.map((chat) => [
      chat.chatId,
      chat.bot,
      chat.queued > 0 ? `${chat.status} (${chat.queued} queued)` : chat.status,
      String(chat.messages),
    ]),
  ])) {
    console.log(line);
  }
}

export function formatMessage(message: ChatMessage): string {
  const who = message.from === "user" ? "you" : message.from;
  return `${who}: ${message.content}`;
}
