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
  channelId?: string,
): ReadonlyMap<string, ChatSession> {
  const client = useStelisClient();
  const [snapshot, setSnapshot] = useState<{
    channelId?: string;
    sessions: ReadonlyMap<string, ChatSession>;
  }>({ sessions: none });
  const [source, setSource] = useState({ client, channelId });
  if (source.client !== client || source.channelId !== channelId) {
    setSource({ client, channelId });
    setSnapshot({ channelId, sessions: none });
  }
  useEffect(() => {
    if (channelId === undefined) {
      return;
    }
    const fold = foldFromSnapshot(CHAT_SNAPSHOT, chatProjection);
    let shown: readonly ChatSession[] | undefined;
    return client.subscribe((stream) => {
      const started = fold(stream).sessions[channelId];
      if (started !== undefined && started !== shown) {
        shown = started;
        setSnapshot({
          channelId,
          sessions: new Map(started.map((session) => [session.runId, session])),
        });
      }
    });
  }, [client, channelId]);
  return snapshot.channelId === channelId ? snapshot.sessions : none;
}
