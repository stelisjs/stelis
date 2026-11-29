import { createInterface } from "node:readline";
import {
  USER_AUTHOR,
  type ChannelMessage,
} from "../core/bots/definitions/bot.js";
import type { ChannelSummary } from "../core/bots/services/chat-service.js";
import {
  ListChannels,
  OpenChannel,
  ReadChannel,
  SendChannelMessage,
  StopChannel,
} from "../core/system/commands/stelis-commands.js";
import { formatRows } from "./run-format.js";
import { CliError, query, request, resolveBaseUrl, send } from "./shared.js";

export interface ChatOptions {
  channel?: string;
  stop?: boolean;
  server?: string;
}

export interface ChatsOptions {
  bot?: string;
  server?: string;
}

const USAGE = "stelis chat <bot> [--channel <id>] [--stop]";

type WaitResult =
  | { message: ChannelMessage }
  | { status: "idle" | "running"; running?: string }
  | { pending: true };

export async function chat(
  bot: string | undefined,
  options: ChatOptions = {},
): Promise<void> {
  const baseUrl = await resolveBaseUrl(options.server);

  if (options.stop) {
    if (options.channel === undefined) {
      throw new CliError("`--stop` needs the channel: --channel <id>.");
    }
    await stopChat(baseUrl, options.channel);
    return;
  }

  const channelId = options.channel ?? (await openChat(baseUrl, bot));
  const { channel: summary, messages } = await readChat(baseUrl, channelId);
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
    channelId,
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
      SendChannelMessage.create({ channelId, content: line }),
    );
  }
  controller.abort();
  await follow;
}

async function stopChat(baseUrl: string, channelId: string): Promise<void> {
  const { stopped } = await send(baseUrl, StopChannel.create({ channelId }));
  console.log(
    stopped
      ? `stopped the running sessions of ${channelId}`
      : `${channelId} has no running session`,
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
  const { channelId } = await send(baseUrl, OpenChannel.create({ bot: name }));
  console.log(
    `channel ${channelId} with ${name}. Continue it later with \`stelis chat ${name} --channel ${channelId}\`.`,
  );
  return channelId;
}

async function followChat(
  baseUrl: string,
  channelId: string,
  summary: ChannelSummary,
  signal: AbortSignal,
): Promise<void> {
  let after = summary.lastMessageId;
  let status = summary.status;
  while (!signal.aborted) {
    const result = await waitForChat(baseUrl, channelId, status, after, signal);
    if (result === undefined || "pending" in result) {
      continue;
    }
    if ("message" in result) {
      after = result.message.messageId;
      if (result.message.authorId !== USER_AUTHOR) {
        console.log(formatMessage(result.message));
      }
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
  channelId: string,
  status: string,
  after: string | undefined,
  signal: AbortSignal,
): Promise<WaitResult | undefined> {
  const params = new URLSearchParams({ status });
  if (after !== undefined) {
    params.set("after", after);
  }
  try {
    return await request<WaitResult>(
      baseUrl,
      `/api/channels/${encodeURIComponent(channelId)}/wait?${params.toString()}`,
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
  channelId: string | undefined,
  options: { server?: string; thread?: string } = {},
): Promise<void> {
  const id = channelId?.trim();
  if (id === undefined || id === "") {
    throw new CliError(
      "Usage: stelis chat history <channel-id> [--thread <message-id>]",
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
  channelId: string,
  threadId?: string,
): Promise<{ channel: ChannelSummary; messages: ChannelMessage[] }> {
  return await query(
    baseUrl,
    ReadChannel.create({ channelId, ...(threadId ? { threadId } : {}) }),
  );
}

export async function channels(options: ChatsOptions = {}): Promise<void> {
  const baseUrl = await resolveBaseUrl(options.server);
  const { channels: list } = await query<{ channels: ChannelSummary[] }>(
    baseUrl,
    ListChannels.create({ bot: options.bot }),
  );
  if (list.length === 0) {
    console.log("no channels.");
    return;
  }
  for (const line of formatRows([
    ["CHANNEL", "NAME", "BOTS", "STATUS", "MESSAGES"],
    ...list.map((channel) => [
      channel.channelId,
      channel.name,
      channel.bots.map(({ bot }) => bot).join(","),
      channel.queued > 0
        ? `${channel.status} (${channel.queued} queued)`
        : channel.status,
      String(channel.messages),
    ]),
  ])) {
    console.log(line);
  }
}

export function formatMessage(message: ChannelMessage): string {
  const who = message.authorId === USER_AUTHOR ? "you" : message.authorId;
  return `${who}: ${message.content}`;
}
