import {
  USER_AUTHOR,
  type BotChannelMessage,
  type BotDef,
  type ChannelMessage,
} from "../definitions/bot.js";
import type { BotSessionEntry } from "../projections/bot-sessions.js";
import type { ChannelState } from "../projections/channel-fold.js";

export const HISTORY_CAP = 5 * 1024;
export const TRIM_AT = 500;

export interface BotPromptInput {
  bot: Pick<BotDef, "id" | "instructions">;
  channel: ChannelState;
  /** The messages that notified the bot, oldest first. */
  messages: readonly ChannelMessage[];
  /** The session this one resumes. */
  resumed?: BotSessionEntry;
  /** Every channel the bot is subscribed to. */
  subscribed: readonly ChannelState[];
  forBot(message: ChannelMessage): BotChannelMessage;
}

export interface BotPrompt {
  prompt: string;
  /** The latest message in the conversation when the prompt was rendered. */
  lastSeenMessageId?: string;
  /** The position of the channel's topic the session knows once it has read the prompt. */
  topicPosition?: number;
}

export function renderBotPrompt(input: BotPromptInput): BotPrompt {
  const { bot, channel, messages, resumed } = input;
  const all = channel.messages;
  const fresh = new Set(messages.map((message) => message.messageId));
  const where = `channel ${channel.channelId}`;
  const mentioned = messages.every((message) =>
    message.mentions.includes(bot.id),
  );
  const newMessages = block(
    mentioned
      ? `you have been mentioned in ${where}`
      : `new messages in ${where}`,
    messages.flatMap((message) =>
      newMessageLines(input.forBot(message), channel),
    ),
  );
  const replyTo = `reply in the channel with sendMessage("${channel.channelId}", message)`;
  const lastSeenMessageId = all.at(-1)?.messageId;
  const meantime = elsewhere(input);
  const { topic } = channel;
  const about =
    topic === undefined || resumed?.topicPosition === topic.position
      ? []
      : [
          block(`${where} ${JSON.stringify(channel.name)} is about`, [
            indent(topic.text),
          ]),
        ];
  const thread =
    channel.thread === undefined || resumed !== undefined
      ? []
      : [threadLine(channel, bot.id)];
  const told = {
    ...(lastSeenMessageId === undefined ? {} : { lastSeenMessageId }),
    ...(topic === undefined ? {} : { topicPosition: topic.position }),
  };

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
        ...about,
        newMessages,
        ...history(
          `since your last turn in channel ${channel.channelId}`,
          channel,
          since,
          HISTORY_CAP,
        ),
        ...meantime,
        replyTo,
      ].join("\n\n"),
      ...told,
    };
  }

  const last = all.findLastIndex((message) => fresh.has(message.messageId));
  const earlier = all
    .slice(0, last < 0 ? all.length : last)
    .filter((message) => !fresh.has(message.messageId));
  const olderMessages = `getMessages("${channel.channelId}", { before: messageId, size: 10 })`;
  const instructions = bot.instructions?.trim();
  return {
    prompt: [
      ...(instructions ? [instructions] : []),
      ...thread,
      ...about,
      newMessages,
      ...history(
        `message history for channel ${channel.channelId}`,
        channel,
        earlier,
        HISTORY_CAP,
      ),
      ...meantime,
      [
        "if a message is trimmed, use getMessage(messageId) to get the full content",
        `for older messages, use ${olderMessages}`,
        "to read another channel you are subscribed to, use getMessages(channelId, { size: 10 })",
        replyTo,
      ].join("\n"),
    ].join("\n\n"),
    ...told,
  };
}

function threadLine({ channelId, name, thread }: ChannelState, bot: string) {
  const { from, by, step } = thread!;
  const opener = by === bot ? "you" : by;
  const here = `channel ${channelId} ${JSON.stringify(name)}`;
  return block(
    step === undefined
      ? `${here} is a thread that ${opener} opened from channel ${from}`
      : `${here} is a thread for one step of a workflow that ${opener} started from channel ${from}`,
    [
      indent(
        `a message from:user is in the user's own words, also one that ${opener} forwarded. What ${opener} added says how ${opener} read it: where the two differ, go by the user's words`,
      ),
      indent(
        step === undefined
          ? `when the work is finished, report it with sendMessage("${channelId}", message, done: true): the report goes to channel ${from} too`
          : `when the work of this step is finished, report it with sendMessage("${channelId}", message, done: true): the step ends with it, and the message is all that the next step gets. If you cannot go on without the user, ask here and end your turn: the workflow waits for the answer`,
      ),
    ],
  );
}

function elsewhere({
  bot,
  channel,
  messages,
  subscribed,
}: BotPromptInput): string[] {
  const first = channel.messages.findIndex(
    (message) => message.messageId === messages[0]?.messageId,
  );
  const previous = channel.messages[first - 1];
  if (previous === undefined) {
    return [];
  }
  const since = Date.parse(previous.at);
  const lines = subscribed.flatMap((other) => {
    if (other.channelId === channel.channelId) {
      return [];
    }
    const count = other.messages.filter(
      (message) =>
        message.authorId !== bot.id && Date.parse(message.at) > since,
    ).length;
    return count === 0
      ? []
      : [
          indent(
            `${count} new message${count === 1 ? "" : "s"} in channel ${other.channelId} "${other.name}"; read them with getMessages("${other.channelId}", { size: ${count} }) if you need them`,
          ),
        ];
  });
  return lines.length === 0
    ? []
    : [block("in the meantime, in your other channels", lines)];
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

function newMessageLines(
  message: BotChannelMessage,
  channel: ChannelState,
): string[] {
  const quoted =
    message.replyTo === undefined
      ? undefined
      : channel.messages.find(({ messageId }) => messageId === message.replyTo);
  return [
    indent(`${from(message, channel)} ${message.content}`),
    ...(quoted === undefined
      ? []
      : [indent(`in reply to ${historyLine(quoted, channel).trimStart()}`, 2)]),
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

function from(
  {
    authorId,
    messageId,
    forwarded,
  }: Pick<ChannelMessage, "authorId" | "messageId" | "forwarded">,
  { thread }: ChannelState,
  replyTo?: string,
): string {
  const about = [
    ...(authorId === USER_AUTHOR && thread === undefined
      ? [`message "${messageId}"`]
      : []),
    ...(forwarded === undefined ? [] : [`forwarded by ${forwarded.by}`]),
    ...(replyTo === undefined ? [] : [`in reply to message "${replyTo}"`]),
  ];
  return `from:${authorId}${about.length === 0 ? "" : ` (${about.join(", ")})`}`;
}

function historyLine(message: ChannelMessage, channel: ChannelState): string {
  const content =
    message.content.length > TRIM_AT
      ? `${message.content.slice(0, TRIM_AT)} (message "${message.messageId}" is trimmed)`
      : message.content;
  return indent(`${from(message, channel, message.replyTo)} ${content}`);
}

function history(
  title: string,
  channel: ChannelState,
  messages: readonly ChannelMessage[],
  cap: number,
): string[] {
  const lines: string[] = [];
  let size = 0;
  for (const message of [...messages].reverse()) {
    const line = historyLine(message, channel);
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
