import type { Envelope } from "../../eventsourcing/definitions/event.js";
import {
  ChannelSessionReset,
  RunStarted,
  ThreadDirectorySet,
} from "../../system/events/stelis-events.js";
import { BOT_SESSION_RUN_TYPE } from "../../system/definitions/stelis-runs.js";

export interface BotSessionEntry {
  sessionId: string;
  turns: number;
  lastSeenMessageId?: string;
}

/** Each conversation's entries by bot id, keyed by the thread id, or the channel id for its top-level messages. */
export type BotSessionMap = ReadonlyMap<
  string,
  ReadonlyMap<string, BotSessionEntry>
>;

export function foldBotSessions(
  state: BotSessionMap,
  event: Envelope,
): BotSessionMap {
  if (RunStarted.is(event)) {
    const { runType, tags } = event.payload;
    const { bot, channelId, threadId, sessionId, lastMessageId } = tags;
    if (
      runType !== BOT_SESSION_RUN_TYPE ||
      typeof bot !== "string" ||
      typeof channelId !== "string" ||
      typeof sessionId !== "string"
    ) {
      return state;
    }
    const key = typeof threadId === "string" ? threadId : channelId;
    const entries = state.get(key);
    const previous = entries?.get(bot);
    const next = new Map(entries);
    next.set(bot, {
      sessionId,
      turns: previous?.sessionId === sessionId ? previous.turns + 1 : 1,
      ...(typeof lastMessageId === "string"
        ? { lastSeenMessageId: lastMessageId }
        : {}),
    });
    return new Map(state).set(key, next);
  }
  if (ChannelSessionReset.is(event)) {
    const { channelId, threadId } = event.payload;
    return without(state, threadId ?? channelId);
  }
  if (ThreadDirectorySet.is(event)) {
    const { channelId, threadId } = event.payload;
    return without(state, threadId ?? channelId);
  }
  return state;
}

function without(state: BotSessionMap, key: string): BotSessionMap {
  if (!state.has(key)) {
    return state;
  }
  const next = new Map(state);
  next.delete(key);
  return next;
}
