import { useEffect, useMemo, useState } from "react";
import { useStelisClient } from "./provider.js";

interface Snapshot {
  chatId: string;
  value: boolean;
  taskId?: string;
  queued: string[];
}

/** A live bot session can remain open while it listens for a user reply. */
export function useChatStatus(chatId: string | undefined, running: boolean) {
  const client = useStelisClient();
  const [waiting, setWaiting] = useState<Snapshot>();
  useEffect(() => {
    setWaiting(undefined);
    if (chatId === undefined || !running) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      try {
        const response = await fetch(`${client.url}/api/chats/${encodeURIComponent(chatId)}`, {
          signal: controller.signal,
        });
        if (!response.ok) throw new Error(`Could not read chat status: ${response.status}`);
        const snapshot = (await response.json()) as {
          waitingForMessage?: boolean;
          running?: string;
          queuedMessageIds?: string[];
        };
        if (!controller.signal.aborted) {
          setWaiting({
            chatId,
            value: snapshot.waitingForMessage === true,
            taskId: snapshot.running,
            queued: snapshot.queuedMessageIds ?? [],
          });
        }
      } catch {
        // A failed poll does not mean a bot waiting for the human resumed work.
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(() => void load(), 1_000);
      }
    };
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [client, chatId, running]);
  const awaitingReply = running && waiting?.chatId === chatId && waiting?.value === true;
  // Stable identities: both are props of a subtree that polls and virtualises.
  const waitingTaskIds = useMemo(() => {
    const ids = new Set<string>();
    if (awaitingReply && waiting?.taskId) ids.add(waiting.taskId);
    return ids;
  }, [awaitingReply, waiting?.taskId]);
  const queued: ReadonlySet<string> = useMemo(
    () =>
      new Set(running && waiting !== undefined && waiting.chatId === chatId ? waiting.queued : []),
    [running, waiting, chatId],
  );
  const runningTaskId =
    running && waiting !== undefined && waiting.chatId === chatId ? waiting.taskId : undefined;
  return {
    thinking: running && !awaitingReply,
    awaitingReply,
    waitingTaskIds,
    queued,
    runningTaskId,
  };
}
