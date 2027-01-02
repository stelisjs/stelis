import type { Envelope } from "../../eventsourcing/definitions/event.js";
import type { WarningHook } from "../../runs/projections/run-fold.js";
import {
  ChannelJoined,
  ChannelLeft,
  ChannelMessageReceived,
  ChannelMessageSent,
  ChannelOpened,
  ChannelSystemMessagePosted,
  ChannelTopicSet,
  ThreadStatusSet,
  type Subscription,
  type ThreadOrigin,
  type ThreadStatus,
} from "../../system/events/stelis-events.js";
import {
  SYSTEM_AUTHOR,
  USER_AUTHOR,
  type ChannelMessage,
} from "../definitions/bot.js";

export interface ChannelTopic {
  text: string;
  position: number;
}

export interface ChannelThread extends ThreadOrigin {
  status: ThreadStatus;
  summary?: string;
}

export interface ChannelState {
  channelId: string;
  name: string;
  bots: readonly Subscription[];
  direct: boolean;
  public: boolean;
  topic?: ChannelTopic;
  thread?: ChannelThread;
  openedAt: Date;
  openedPosition: number;
  messages: readonly ChannelMessage[];
}

export type ChannelMap = ReadonlyMap<string, ChannelState>;

const noop: WarningHook = () => {};

export function foldChannel(
  state: ChannelMap,
  event: Envelope,
  warn: WarningHook = noop,
): ChannelMap {
  if (ChannelOpened.is(event)) {
    const { channelId, name, bots, direct, topic, thread } = event.payload;
    const open = state.get(channelId);
    return replace(
      state,
      open === undefined
        ? {
            channelId,
            name,
            bots,
            direct: direct === true,
            public: event.payload.public === true,
            ...(topic
              ? { topic: { text: topic, position: event.position } }
              : {}),
            ...(thread ? { thread: { ...thread, status: "open" } } : {}),
            openedAt: event.timestamp,
            openedPosition: event.position,
            messages: [],
          }
        : { ...open, name, bots },
    );
  }

  if (ChannelTopicSet.is(event)) {
    const { channelId, topic } = event.payload;
    const channel = state.get(channelId);
    if (channel === undefined) {
      warn(`Ignoring ${event.type} for unknown channel "${channelId}".`);
      return state;
    }
    return replace(state, {
      ...channel,
      topic: { text: topic, position: event.position },
    });
  }

  if (ThreadStatusSet.is(event)) {
    const { channelId, status, summary } = event.payload;
    const channel = state.get(channelId);
    if (channel?.thread === undefined) {
      warn(`Ignoring ${event.type} for "${channelId}", which is no thread.`);
      return state;
    }
    return replace(state, {
      ...channel,
      thread: {
        ...channel.thread,
        status,
        ...(summary === undefined ? {} : { summary }),
      },
    });
  }

  if (ChannelJoined.is(event) || ChannelLeft.is(event)) {
    const { channelId } = event.payload;
    const channel = state.get(channelId);
    if (channel === undefined) {
      warn(`Ignoring ${event.type} for unknown channel "${channelId}".`);
      return state;
    }
    return replace(state, {
      ...channel,
      bots: subscriptionsAfter(channel.bots, event.payload),
    });
  }

  if (ChannelMessageReceived.is(event)) {
    const { channelId, messageId, replyTo, content, mentions, attachments } =
      event.payload;
    const { forwarded } = event.payload;
    return appendMessage(
      state,
      event,
      {
        messageId,
        channelId,
        ...(replyTo ? { replyTo } : {}),
        authorId: USER_AUTHOR,
        mentions,
        content,
        ...(forwarded ? { forwarded } : {}),
        ...(attachments ? { attachments } : {}),
        at: event.timestamp.toISOString(),
      },
      warn,
    );
  }

  if (ChannelMessageSent.is(event)) {
    const { channelId, authorId, messageId, content, mentions } = event.payload;
    const { notice, attachments, done, data } = event.payload;
    return appendMessage(
      state,
      event,
      {
        messageId,
        channelId,
        authorId,
        mentions,
        content,
        ...(notice ? { notice } : {}),
        ...(done ? { done } : {}),
        ...(data ? { data } : {}),
        ...(attachments ? { attachments } : {}),
        ...(event.runId ? { runId: event.runId } : {}),
        at: event.timestamp.toISOString(),
      },
      warn,
    );
  }

  if (ChannelSystemMessagePosted.is(event)) {
    const { channelId, messageId, content, mentions, data } = event.payload;
    return appendMessage(
      state,
      event,
      {
        messageId,
        channelId,
        authorId: SYSTEM_AUTHOR,
        mentions,
        content,
        ...(data ? { data } : {}),
        at: event.timestamp.toISOString(),
      },
      warn,
    );
  }

  return state;
}

export function subscriptionsAfter(
  bots: readonly Subscription[],
  joinedOrLeft: { bot: string; notify?: Subscription["notify"] },
): Subscription[] {
  const { bot, notify } = joinedOrLeft;
  if (notify === undefined) {
    return bots.filter((subscription) => subscription.bot !== bot);
  }
  const index = bots.findIndex((subscription) => subscription.bot === bot);
  return index < 0
    ? [...bots, { bot, notify }]
    : bots.map((subscription, at) =>
        at === index ? { bot, notify } : subscription,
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
