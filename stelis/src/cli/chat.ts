import { createInterface } from "node:readline";
import type { ChatMessage } from "../core/bots/bot.js";
import type { ChatSummary } from "../core/bots/chat-service.js";
import { formatRows } from "./run-format.js";
import { CliError, request, resolveBaseUrl } from "./shared.js";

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

export async function chat(bot: string | undefined, options: ChatOptions = {}): Promise<void> {
  const baseUrl = await resolveBaseUrl(options.server);

  if (options.stop) {
    if (options.chat === undefined) {
      throw new CliError("`--stop` needs the chat: --chat <id>.");
    }
    await stopChat(baseUrl, options.chat);
    return;
  }

  const chatId = options.chat ?? (await openChat(baseUrl, bot));
  const summary = await request<ChatSummary>(baseUrl, `/api/chats/${encodeURIComponent(chatId)}`);
  if (summary === undefined) {
    throw new CliError(`No chat "${chatId}".`);
  }
  const messages = await history(baseUrl, chatId);
  for (const message of messages) {
    console.log(formatMessage(message));
  }
  console.log(`[${summary.status}${summary.queued > 0 ? `, ${summary.queued} queued` : ""}]`);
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
    await request(baseUrl, `/api/chats/${encodeURIComponent(chatId)}/messages`, {
      method: "POST",
      body: { content: line },
    });
  }
  controller.abort();
  await follow;
}

async function stopChat(baseUrl: string, chatId: string): Promise<void> {
  const stopped = await request<{ stopped: boolean }>(
    baseUrl,
    `/api/chats/${encodeURIComponent(chatId)}/stop`,
    { method: "POST" },
  );
  console.log(
    stopped?.stopped
      ? `stopped the running session of ${chatId}`
      : `${chatId} has no running session`,
  );
}

async function openChat(baseUrl: string, bot: string | undefined): Promise<string> {
  const name = bot?.trim();
  if (name === undefined || name === "") {
    throw new CliError(`Usage: ${USAGE}`);
  }
  const opened = await request<{ chatId: string }>(
    baseUrl,
    `/api/bots/${encodeURIComponent(name)}/chats`,
    { method: "POST" },
  );
  if (opened === undefined) {
    throw new CliError("The server opened the chat without an id.");
  }
  const chatId = opened.chatId;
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
      console.log(`[session ${status === "running" ? `started: ${result.running}` : "ended"}]`);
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
  const query = new URLSearchParams({ from: "bot", status });
  if (after !== undefined) {
    query.set("after", after);
  }
  try {
    return await request<WaitResult>(
      baseUrl,
      `/api/chats/${encodeURIComponent(chatId)}/wait?${query}`,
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
  options: { server?: string } = {},
): Promise<void> {
  const id = chatId?.trim();
  if (id === undefined || id === "") {
    throw new CliError("Usage: stelis chat history <chat-id>");
  }
  const baseUrl = await resolveBaseUrl(options.server);
  const messages = await history(baseUrl, id);
  if (messages.length === 0) {
    console.log("no messages yet.");
    return;
  }
  for (const message of messages) {
    console.log(formatMessage(message));
  }
}

async function history(baseUrl: string, chatId: string): Promise<ChatMessage[]> {
  const body = await request<{ messages: ChatMessage[] }>(
    baseUrl,
    `/api/chats/${encodeURIComponent(chatId)}/messages`,
  );
  return body?.messages ?? [];
}

export async function chats(options: ChatsOptions = {}): Promise<void> {
  const baseUrl = await resolveBaseUrl(options.server);
  const query = options.bot === undefined ? "" : `?bot=${encodeURIComponent(options.bot)}`;
  const body = await request<{ chats: ChatSummary[] }>(baseUrl, `/api/chats${query}`);
  const list = body?.chats ?? [];
  if (list.length === 0) {
    console.log("no chats.");
    return;
  }
  for (const line of formatRows([
    ["CHAT", "BOT", "CHANNEL", "STATUS", "MESSAGES"],
    ...list.map((chat) => [
      chat.chatId,
      chat.bot,
      chat.channelId ?? "-",
      chat.queued > 0 ? `${chat.status} (${chat.queued} queued)` : chat.status,
      String(chat.messages),
    ]),
  ])) {
    console.log(line);
  }
}

export function formatMessage(message: ChatMessage): string {
  const who = message.from === "bot" ? "bot" : "you";
  return `${who}: ${message.content}`;
}
