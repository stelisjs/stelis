import { useEffect, useState } from "react";
import { useStelisClient } from "./provider.js";

interface Snapshot {
  chatId: string;
  value: boolean;
  runId?: string;
  queued: string[];
  activity?: string;
}

export function useChatStatus(chatId: string | undefined, running: boolean) {
  const client = useStelisClient();
  const [waiting, setWaiting] = useState<Snapshot>();
  const [source, setSource] = useState({ client, chatId, running });
  if (source.client !== client || source.chatId !== chatId || source.running !== running) {
    setSource({ client, chatId, running });
    setWaiting(undefined);
  }
  useEffect(() => {
    if (chatId === undefined || !running) {
      return;
    }
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const response = await fetch(`${client.url}/api/chats/${encodeURIComponent(chatId)}`, {
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(`Could not read chat status: ${response.status}`);
        }
        const snapshot = (await response.json()) as {
          waitingForMessage?: boolean;
          running?: string;
          queuedMessageIds?: string[];
          activity?: string;
        };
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
  }, [client, chatId, running]);
  const awaitingReply = running && waiting?.chatId === chatId && waiting?.value === true;
  const waitingRunIds = new Set<string>(awaitingReply && waiting?.runId ? [waiting.runId] : []);
  const queued: ReadonlySet<string> = new Set(
    running && waiting !== undefined && waiting.chatId === chatId ? waiting.queued : [],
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
