import type {
  BotChannelMessage,
  BotDef,
  ChannelMessage,
} from "../definitions/bot.js";
import type { BotSessionEntry } from "../projections/bot-sessions.js";
import {
  conversation,
  type ChannelState,
} from "../projections/channel-fold.js";

export const HISTORY_CAP = 5 * 1024;
export const CHANNEL_HISTORY_IN_THREAD_CAP = 2 * 1024;
export const TRIM_AT = 500;

export interface BotPromptInput {
  bot: Pick<BotDef, "id" | "instructions">;
  channel: ChannelState;
  threadId?: string;
  /** The messages that notified the bot, oldest first. */
  messages: readonly ChannelMessage[];
  /** The session this one resumes. */
  resumed?: BotSessionEntry;
  /** Every channel the bot is subscribed to. */
  subscribed: readonly ChannelState[];
  now: number;
  forBot(message: ChannelMessage): BotChannelMessage;
}

export interface BotPrompt {
  prompt: string;
  /** The latest message in the conversation when the prompt was rendered. */
  lastSeenMessageId?: string;
}

export function renderBotPrompt(input: BotPromptInput): BotPrompt {
  const { bot, channel, threadId, messages, resumed } = input;
  const all = conversation(channel.messages, threadId);
  const fresh = new Set(messages.map((message) => message.messageId));
  const where =
    threadId === undefined
      ? `channel ${channel.channelId}`
      : `channel ${channel.channelId}, thread ${threadId}`;
  const mentioned = messages.every((message) =>
    message.mentions.includes(bot.id),
  );
  const newMessages = block(
    mentioned
      ? `you have been mentioned in ${where}`
      : `new messages in ${where}`,
    messages.flatMap((message) => newMessageLines(input.forBot(message))),
  );
  const replyTo =
    threadId === undefined
      ? `reply in the channel with sendMessage("${channel.channelId}", message)`
      : `reply in the thread with sendMessage("${threadId}", message)`;
  const lastSeenMessageId = all.at(-1)?.messageId;

  if (resumed !== undefined) {
    const seen = all.findIndex(
      (message) => message.messageId === resumed.lastSeenMessageId,
    );
    const since = all
      .slice(seen + 1)
      .filter(
        (message) =>
          !fresh.has(message.messageId) && message.authorId !== bot.id,
      );
    return {
      prompt: [
        newMessages,
        ...history(
          threadId === undefined
            ? `since your last turn in channel ${channel.channelId}`
            : `since your last turn in thread ${threadId}`,
          since,
          HISTORY_CAP,
        ),
        replyTo,
      ].join("\n\n"),
      ...(lastSeenMessageId === undefined ? {} : { lastSeenMessageId }),
    };
  }

  const last = all.findLastIndex((message) => fresh.has(message.messageId));
  const earlier = all
    .slice(0, last < 0 ? all.length : last)
    .filter((message) => !fresh.has(message.messageId));
  const histories =
    threadId === undefined
      ? history(
          `message history for channel ${channel.channelId}`,
          earlier,
          HISTORY_CAP,
        )
      : [
          ...history(
            `message history for thread ${threadId}`,
            earlier,
            HISTORY_CAP,
          ),
          ...history(
            `message history for channel ${channel.channelId}`,
            conversation(channel.messages).filter(
              (message) => message.messageId !== threadId,
            ),
            CHANNEL_HISTORY_IN_THREAD_CAP,
          ),
        ];
  const olderMessages =
    threadId === undefined
      ? `getMessages("${channel.channelId}", { before: messageId, size: 10 })`
      : `getMessages("${channel.channelId}", { threadId: "${threadId}", before: messageId, size: 10 })`;
  const instructions = bot.instructions?.trim();
  return {
    prompt: [
      ...(instructions ? [instructions] : []),
      newMessages,
      ...histories,
      block(
        "you are subscribed to",
        input.subscribed.map((each) => subscription(each, input.now)),
      ),
      [
        "if a message is trimmed, use getMessage(messageId) to get the full content",
        `for older messages, use ${olderMessages}`,
        replyTo,
      ].join("\n"),
    ].join("\n\n"),
    ...(lastSeenMessageId === undefined ? {} : { lastSeenMessageId }),
  };
}

function block(title: string, lines: readonly string[]): string {
  return [title, ...lines].join("\n");
}

function indent(text: string, depth = 1): string {
  const pad = "    ".repeat(depth);
  return text
    .split("\n")
    .map((line) => `${pad}${line}`)
    .join("\n");
}

function newMessageLines(message: BotChannelMessage): string[] {
  return [
    indent(`from:${message.authorId} ${message.content}`),
    ...(message.attachments?.length
      ? [
          indent(
            `attachments (read each local path with your file tools; link its url): ${JSON.stringify(message.attachments)}`,
            2,
          ),
        ]
      : []),
  ];
}

function historyLine(message: ChannelMessage): string {
  const content =
    message.content.length > TRIM_AT
      ? `${message.content.slice(0, TRIM_AT)} (message "${message.messageId}" is trimmed)`
      : message.content;
  return indent(`from:${message.authorId} ${content}`);
}

function history(
  title: string,
  messages: readonly ChannelMessage[],
  cap: number,
): string[] {
  const lines: string[] = [];
  let size = 0;
  for (const message of [...messages].reverse()) {
    const line = historyLine(message);
    size += line.length + 1;
    if (size > cap) {
      break;
    }
    lines.unshift(line);
  }
  return lines.length === 0
    ? []
    : [block(`${title} (capped at ${cap / 1024}kb)`, lines)];
}

function subscription(channel: ChannelState, now: number): string {
  const last = channel.messages.at(-1);
  const when =
    last === undefined
      ? "no messages yet"
      : `last message ${ago(now - Date.parse(last.at))}`;
  return indent(`channel ${channel.channelId} "${channel.name}" (${when})`);
}

function ago(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  if (minutes < 1) {
    return "just now";
  }
  if (minutes < 60) {
    return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  }
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}
