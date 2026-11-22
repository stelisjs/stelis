import { useEffect, useState } from "react";
import type { ChatSummary } from "../core/bots/services/chat-service.js";
import { ReadChat } from "../core/system/commands/stelis-commands.js";
import { useStelisClient } from "./provider.js";
import { ask } from "./system-requests.js";

interface Snapshot {
  chatId: string;
  value: boolean;
  runId?: string;
  queued: string[];
  activity?: string;
}

export function useChatStatus(
  chatId: string | undefined,
  running: boolean,
  threadId?: string,
) {
  const client = useStelisClient();
  const [waiting, setWaiting] = useState<Snapshot>();
  const [source, setSource] = useState({ client, chatId, running, threadId });
  if (
    source.client !== client ||
    source.chatId !== chatId ||
    source.running !== running ||
    source.threadId !== threadId
  ) {
    setSource({ client, chatId, running, threadId });
    setWaiting(undefined);
  }
  useEffect(() => {
    if (chatId === undefined || !running) {
      return;
    }
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let after: string | undefined;
    const load = async () => {
      try {
        const { chat: snapshot } = await ask<{ chat: ChatSummary }>(
          client,
          ReadChat.create({ chatId, after, ...(threadId ? { threadId } : {}) }),
        );
        after = snapshot.lastMessageId;
        if (!controller.signal.aborted) {
          setWaiting({
            chatId,
            value: snapshot.waitingForMessage === true,
            runId: snapshot.running,
            queued: snapshot.queuedMessageIds ?? [],
            activity: snapshot.activity,
          });
        }
      } catch {
        return;
      } finally {
        if (!controller.signal.aborted) {
          timer = setTimeout(() => void load(), 1_000);
        }
      }
    };
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [client, chatId, running, threadId]);
  const awaitingReply =
    running && waiting?.chatId === chatId && waiting?.value === true;
  const waitingRunIds = new Set<string>(
    awaitingReply && waiting?.runId ? [waiting.runId] : [],
  );
  const queued: ReadonlySet<string> = new Set(
    running && waiting !== undefined && waiting.chatId === chatId
      ? waiting.queued
      : [],
  );
  const current = running && waiting !== undefined && waiting.chatId === chatId;
  return {
    thinking: running && !awaitingReply,
    activity: current ? waiting.activity : undefined,
    awaitingReply,
    waitingRunIds,
    queued,
    runningRunId: current ? waiting.runId : undefined,
  };
}
