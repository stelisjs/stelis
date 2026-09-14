import { useEffect, useState } from "react";
import { useStelisClient } from "./provider.js";

/** A live bot session can remain open while it listens for a user reply. */
export function useChatThinking(chatId: string | undefined, running: boolean): boolean {
  const client = useStelisClient();
  const [waiting, setWaiting] = useState<{ chatId: string; value: boolean }>();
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
        const snapshot = await response.json() as { waitingForMessage?: boolean };
        if (!controller.signal.aborted) setWaiting({ chatId, value: snapshot.waitingForMessage === true });
      } catch {
        if (!controller.signal.aborted) setWaiting(undefined);
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(() => void load(), 1_000);
      }
    };
    void load();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [client, chatId, running]);
  return running && !(waiting?.chatId === chatId && waiting?.value);
}
