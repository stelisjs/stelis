import { useEffect, useState } from "react";
import type { ChannelSummary } from "../core/bots/services/chat-service.js";
import { ReadChannel } from "../core/system/commands/stelis-commands.js";
import { useStelisClient } from "./provider.js";
import { ask } from "./system-requests.js";

interface Snapshot {
  channelId: string;
  runId?: string;
  queued: string[];
  activity?: string;
}

export function useChatStatus(
  channelId: string | undefined,
  running: boolean,
  threadId?: string,
) {
  const client = useStelisClient();
  const [waiting, setWaiting] = useState<Snapshot>();
  const [source, setSource] = useState({
    client,
    channelId,
    running,
    threadId,
  });
  if (
    source.client !== client ||
    source.channelId !== channelId ||
    source.running !== running ||
    source.threadId !== threadId
  ) {
    setSource({ client, channelId, running, threadId });
    setWaiting(undefined);
  }
  useEffect(() => {
    if (channelId === undefined || !running) {
      return;
    }
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let after: string | undefined;
    const load = async () => {
      try {
        const { channel: snapshot } = await ask<{ channel: ChannelSummary }>(
          client,
          ReadChannel.create({
            channelId,
            after,
            ...(threadId ? { threadId } : {}),
          }),
        );
        after = snapshot.lastMessageId;
        if (!controller.signal.aborted) {
          setWaiting({
            channelId,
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
  }, [client, channelId, running, threadId]);
  const queued: ReadonlySet<string> = new Set(
    running && waiting !== undefined && waiting.channelId === channelId
      ? waiting.queued
      : [],
  );
  const current =
    running && waiting !== undefined && waiting.channelId === channelId;
  return {
    thinking: running,
    activity: current ? waiting.activity : undefined,
    queued,
    runningRunId: current ? waiting.runId : undefined,
  };
}
