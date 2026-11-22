import { useEffect, useState } from "react";
import {
  CHAT_SNAPSHOT,
  chatProjection,
} from "../core/bots/projections/chat-projection.js";
import type { ChatSession } from "../core/runs/projections/run-session.js";
import { useStelisClient } from "./provider.js";
import { foldFromSnapshot } from "./fold-from-snapshot.js";

const none: ReadonlyMap<string, ChatSession> = new Map();

export function useChatSessions(
  chatId?: string,
): ReadonlyMap<string, ChatSession> {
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
    if (chatId === undefined) {
      return;
    }
    const fold = foldFromSnapshot(CHAT_SNAPSHOT, chatProjection);
    let shown: readonly ChatSession[] | undefined;
    return client.subscribe((stream) => {
      const started = fold(stream).sessions[chatId];
      if (started !== undefined && started !== shown) {
        shown = started;
        setSnapshot({
          chatId,
          sessions: new Map(started.map((session) => [session.runId, session])),
        });
      }
    });
  }, [client, chatId]);
  return snapshot.chatId === chatId ? snapshot.sessions : none;
}
