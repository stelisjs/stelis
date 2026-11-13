import { useEffect, useState } from "react";
import { RunStarted } from "../core/system/stelis-events.js";
import { BOT_SESSION_RUN_TYPE, STEP_RUN_TYPE } from "../core/system/stelis-runs.js";
import { useStelisClient } from "./provider.js";
import { sessionFromRun, type ChatSession } from "./run-session.js";

const none: ReadonlyMap<string, ChatSession> = new Map();

export function useChatSessions(chatId?: string): ReadonlyMap<string, ChatSession> {
  const client = useStelisClient();
  const [snapshot, setSnapshot] = useState<{
    chatId?: string;
    sessions: ReadonlyMap<string, ChatSession>;
  }>({ sessions: none });
  const [source, setSource] = useState({ client, chatId });
  if (source.client !== client || source.chatId !== chatId) {
    setSource({ client, chatId });
    setSnapshot({ chatId, sessions: none });
  }
  useEffect(() => {
    let folded = 0;
    const sessions = new Map<string, ChatSession>();
    const steps = new Map<string, number>();
    if (chatId === undefined) {
      return;
    }
    return client.subscribe(({ events }) => {
      let changed = false;
      for (; folded < events.length; folded++) {
        const event = events[folded]!;
        if (event.kind !== "event" || event.correlationId !== chatId) {
          continue;
        }
        if (!RunStarted.is(event)) {
          continue;
        }
        const { runId, runType } = event.payload;
        if (
          sessions.has(runId) ||
          (runType !== BOT_SESSION_RUN_TYPE && runType !== STEP_RUN_TYPE)
        ) {
          continue;
        }
        sessions.set(runId, sessionFromRun(event.payload, steps));
        changed = true;
      }
      if (changed) {
        setSnapshot({ chatId, sessions: new Map(sessions) });
      }
    });
  }, [client, chatId]);
  return snapshot.chatId === chatId ? snapshot.sessions : none;
}
