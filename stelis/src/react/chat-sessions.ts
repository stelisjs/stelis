import { useEffect, useState } from "react";
import { RunStarted } from "../stelisEvents.js";
import { BOT_SESSION_RUN_TYPE, WORKFLOW_STEP_RUN_TYPE } from "../stelisRuns.js";
import { workflowNameFromOrigin } from "../runs/workflow.js";
import { useStelisClient } from "./provider.js";

export interface ChatSession {
  runId: string;
  workflow?: string;
  workflowId?: string;
  step?: number;
  command?: string;
  cwd?: string;
  // A finished run declared a command for reopening its terminal.
  reopenable?: boolean;
}

const none: ReadonlyMap<string, ChatSession> = new Map();

/** Discover a chat's terminals from the shared event stream, including completed workflow steps. */
export function useChatSessions(chatId?: string): ReadonlyMap<string, ChatSession> {
  const client = useStelisClient();
  const [snapshot, setSnapshot] = useState<{
    chatId?: string;
    sessions: ReadonlyMap<string, ChatSession>;
  }>({ sessions: none });
  useEffect(() => {
    let folded = 0;
    const sessions = new Map<string, ChatSession>();
    const steps = new Map<string, number>();
    setSnapshot({ chatId, sessions: none });
    if (chatId === undefined) return;
    return client.subscribe(({ events }) => {
      let changed = false;
      for (; folded < events.length; folded++) {
        const event = events[folded]!;
        if (event.kind !== "event" || event.correlationId !== chatId) continue;
        if (!RunStarted.is(event)) continue;
        const { runId, runType, input } = event.payload;
        if (
          sessions.has(runId) ||
          (runType !== BOT_SESSION_RUN_TYPE && event.workflowId === undefined)
        )
          continue;
        let step: number | undefined;
        if (runType === WORKFLOW_STEP_RUN_TYPE && event.workflowId !== undefined) {
          step = (steps.get(event.workflowId) ?? 0) + 1;
          steps.set(event.workflowId, step);
        }
        sessions.set(runId, {
          runId,
          workflowId: event.workflowId,
          step,
          workflow:
            event.workflowId === undefined
              ? undefined
              : typeof input.workflow === "string"
                ? input.workflow
                : (workflowNameFromOrigin(event.origin) ?? runType),
          command: typeof input.command === "string" ? input.command : undefined,
          cwd: typeof input.cwd === "string" ? input.cwd : undefined,
          reopenable: typeof input.reopenTerminal === "string" || typeof input.reopen === "string",
        });
        changed = true;
      }
      if (changed) setSnapshot({ chatId, sessions: new Map(sessions) });
    });
  }, [client, chatId]);
  return snapshot.chatId === chatId ? snapshot.sessions : none;
}
