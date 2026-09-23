import { useEffect, useState } from "react";
import { TaskDispatched } from "../stelisEvents.js";
import { BOT_SESSION_TASK_TYPE, WORKFLOW_STEP_TASK_TYPE } from "../stelisTasks.js";
import { workflowNameFromOrigin } from "../tasks/workflow.js";
import { useStelisClient } from "./provider.js";

export interface ChatSession {
  taskId: string;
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
        if (!TaskDispatched.is(event)) continue;
        const { taskId, taskType, input } = event.payload;
        if (
          sessions.has(taskId) ||
          (taskType !== BOT_SESSION_TASK_TYPE && event.workflowId === undefined)
        )
          continue;
        let step: number | undefined;
        if (taskType === WORKFLOW_STEP_TASK_TYPE && event.workflowId !== undefined) {
          step = (steps.get(event.workflowId) ?? 0) + 1;
          steps.set(event.workflowId, step);
        }
        sessions.set(taskId, {
          taskId,
          workflowId: event.workflowId,
          step,
          workflow:
            event.workflowId === undefined
              ? undefined
              : typeof input.workflow === "string"
                ? input.workflow
                : (workflowNameFromOrigin(event.origin) ?? taskType),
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
