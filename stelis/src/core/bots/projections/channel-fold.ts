import type { Envelope } from "../../eventsourcing/definitions/event.js";
import type { WarningHook } from "../../runs/projections/run-fold.js";
import {
  ChannelMessageReceived,
  ChannelMessageSent,
  ChannelOpened,
  ChannelSystemMessagePosted,
  ThreadDirectorySet,
  type Subscription,
} from "../../system/events/stelis-events.js";
import {
  SYSTEM_AUTHOR,
  USER_AUTHOR,
  type ChannelMessage,
} from "../definitions/bot.js";

export interface ChannelState {
  channelId: string;
  name: string;
  bots: readonly Subscription[];
  direct: boolean;
  openedAt: Date;
  openedPosition: number;
  messages: readonly ChannelMessage[];
  /** The directory each thread's bot sessions run in, by thread id. */
  directories: Readonly<Record<string, string>>;
  /** The directory the bot sessions of the top-level messages, and of each thread without one, run in. */
  directory?: string;
}

export type ChannelMap = ReadonlyMap<string, ChannelState>;

const noop: WarningHook = () => {};

export function foldChannel(
  state: ChannelMap,
  event: Envelope,
  warn: WarningHook = noop,
): ChannelMap {
  if (ChannelOpened.is(event)) {
    const { channelId, name, bots, direct } = event.payload;
    const open = state.get(channelId);
    return replace(
      state,
      open === undefined
        ? {
            channelId,
            name,
            bots,
            direct: direct === true,
            openedAt: event.timestamp,
            openedPosition: event.position,
            messages: [],
            directories: {},
          }
        : { ...open, name, bots },
    );
  }

  if (ChannelMessageReceived.is(event)) {
    const { channelId, messageId, threadId, content, mentions, attachments } =
      event.payload;
    return appendMessage(
      state,
      event,
      {
        messageId,
        channelId,
        ...(threadId ? { threadId } : {}),
        authorId: USER_AUTHOR,
        mentions,
        content,
        ...(attachments ? { attachments } : {}),
        at: event.timestamp.toISOString(),
      },
      warn,
    );
  }

  if (ChannelMessageSent.is(event)) {
    const { channelId, authorId, messageId, threadId, content, mentions } =
      event.payload;
    const { notice, attachments, done } = event.payload;
    return appendMessage(
      state,
      event,
      {
        messageId,
        channelId,
        ...(threadId ? { threadId } : {}),
        authorId,
        mentions,
        content,
        ...(notice ? { notice } : {}),
        ...(done ? { done } : {}),
        ...(attachments ? { attachments } : {}),
        ...(event.runId ? { runId: event.runId } : {}),
        at: event.timestamp.toISOString(),
      },
      warn,
    );
  }

  if (ChannelSystemMessagePosted.is(event)) {
    const { channelId, messageId, threadId, content, mentions, data } =
      event.payload;
    return appendMessage(
      state,
      event,
      {
        messageId,
        channelId,
        ...(threadId ? { threadId } : {}),
        authorId: SYSTEM_AUTHOR,
        mentions,
        content,
        ...(data ? { data } : {}),
        at: event.timestamp.toISOString(),
      },
      warn,
    );
  }

  if (ThreadDirectorySet.is(event)) {
    const { channelId, threadId, cwd } = event.payload;
    const channel = state.get(channelId);
    if (channel === undefined) {
      warn(`Ignoring ${event.type} for unknown channel "${channelId}".`);
      return state;
    }
    return replace(
      state,
      threadId === undefined
        ? { ...channel, directory: cwd }
        : {
            ...channel,
            directories: { ...channel.directories, [threadId]: cwd },
          },
    );
  }

  return state;
}

export function conversationDirectory(
  channel: ChannelState,
  threadId?: string,
): string | undefined {
  return (
    (threadId === undefined ? undefined : channel.directories[threadId]) ??
    channel.directory
  );
}

export function conversation<T extends ChannelMessage>(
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
  state: ChannelMap,
  event: Envelope,
  message: ChannelMessage,
  warn: WarningHook,
): ChannelMap {
  const channel = state.get(message.channelId);
  if (channel === undefined) {
    warn(`Ignoring ${event.type} for unknown channel "${message.channelId}".`);
    return state;
  }
  return replace(state, {
    ...channel,
    messages: [...channel.messages, message],
  });
}

function replace(state: ChannelMap, channel: ChannelState): ChannelMap {
  const next = new Map(state);
  next.set(channel.channelId, channel);
  return next;
}
