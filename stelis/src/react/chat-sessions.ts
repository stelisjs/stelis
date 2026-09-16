import { useEffect, useState } from "react";
import { TaskClaimed, TaskDispatched, TaskFailed, TaskSucceeded } from "../stelisEvents.js";
import { BOT_SESSION_TASK_TYPE, WORKFLOW_STEP_TASK_TYPE } from "../stelisTasks.js";
import { workflowNameFromOrigin } from "../tasks/workflow.js";
import { useStelisClient } from "./provider.js";

export interface ChatSession {
  taskId: string;
  startedAt?: number;
  completedAt?: number;
  workflow?: string;
  workflowId?: string;
  step?: number;
  command?: string;
  cwd?: string;
  // A bot session that continues the conversation of the one before it.
  reopen?: boolean;
}

/** Discover terminals from the shared event stream, including completed workflow steps. */
export function useChatSessions(chatId?: string): readonly ChatSession[] {
  const client = useStelisClient();
  const [snapshot, setSnapshot] = useState<{ chatId?: string; sessions: ChatSession[] }>({
    sessions: [],
  });
  useEffect(() => {
    let folded = 0;
    const sessions = new Map<string, ChatSession>();
    const steps = new Map<string, number>();
    setSnapshot({ chatId, sessions: [] });
    if (chatId === undefined) return;
    return client.subscribe(({ events }) => {
      let changed = false;
      for (; folded < events.length; folded++) {
        const event = events[folded]!;
        if (event.kind !== "event") continue;
        if (TaskClaimed.is(event) || TaskSucceeded.is(event) || TaskFailed.is(event)) {
          const session = sessions.get(event.payload.taskId);
          if (session) {
            const timestamp = event.timestamp.getTime();
            sessions.set(session.taskId, {
              ...session,
              ...(TaskClaimed.is(event) ? { startedAt: timestamp } : { completedAt: timestamp }),
            });
            changed = true;
          }
          continue;
        }
        if (event.correlationId !== chatId || !TaskDispatched.is(event)) continue;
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
          startedAt: event.timestamp.getTime(),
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
          reopen: input.reopen === true,
        });
        changed = true;
      }
      if (changed) setSnapshot({ chatId, sessions: [...sessions.values()] });
    });
  }, [client, chatId]);
  return snapshot.chatId === chatId ? snapshot.sessions : [];
}
