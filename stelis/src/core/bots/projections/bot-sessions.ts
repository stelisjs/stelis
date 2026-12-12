import type { Envelope } from "../../eventsourcing/definitions/event.js";
import {
  ChannelSessionReset,
  RunStarted,
} from "../../system/events/stelis-events.js";
import { BOT_SESSION_RUN_TYPE } from "../../system/definitions/stelis-runs.js";

export interface BotSessionEntry {
  sessionId: string;
  turns: number;
  lastSeenMessageId?: string;
  /** The directory the session ran in; a session elsewhere starts a new conversation. */
  cwd?: string;
  /** The position of the channel's topic the session was last told. */
  topicPosition?: number;
}

/** Each channel's entries by bot id, keyed by channel id. */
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
    const { bot, channelId, sessionId, lastMessageId, cwd, topicPosition } =
      tags;
    if (
      runType !== BOT_SESSION_RUN_TYPE ||
      typeof bot !== "string" ||
      typeof channelId !== "string" ||
      typeof sessionId !== "string"
    ) {
      return state;
    }
    const entries = state.get(channelId);
    const previous = entries?.get(bot);
    const next = new Map(entries);
    next.set(bot, {
      sessionId,
      turns: previous?.sessionId === sessionId ? previous.turns + 1 : 1,
      ...(typeof lastMessageId === "string"
        ? { lastSeenMessageId: lastMessageId }
        : {}),
      ...(typeof cwd === "string" ? { cwd } : {}),
      ...(typeof topicPosition === "number" ? { topicPosition } : {}),
    });
    return new Map(state).set(channelId, next);
  }
  if (ChannelSessionReset.is(event)) {
    return without(state, event.payload.channelId);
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
