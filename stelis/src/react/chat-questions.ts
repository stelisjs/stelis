import { useEffect, useState } from "react";
import { TaskDispatched } from "../stelisEvents.js";
import { ASK_TASK_TYPE, BOT_SESSION_TASK_TYPE } from "../stelisTasks.js";
import { foldTask, isTerminal, type TaskMap } from "../tasks/task-fold.js";
import { useStelisClient } from "./provider.js";

/** Worker questions remain open between the bot's short workflow waits. */
export function useChatQuestions(chatId?: string): ReadonlySet<string> {
  const client = useStelisClient();
  const [snapshot, setSnapshot] = useState<{ chatId?: string; waiting: Set<string> }>();
  useEffect(() => {
    let folded = 0;
    let tasks: TaskMap = new Map();
    setSnapshot(undefined);
    if (chatId === undefined) return;
    return client.subscribe(({ events }) => {
      const previous = tasks;
      for (; folded < events.length; folded++) {
        const event = events[folded]!;
        if (event.kind !== "event") continue;
        if (TaskDispatched.is(event) && event.correlationId !== chatId) continue;
        tasks = foldTask(tasks, event);
      }
      if (tasks === previous) return;
      const waiting = new Set<string>();
      for (const task of tasks.values()) {
        if (task.taskType !== ASK_TASK_TYPE || isTerminal(task.status)) continue;
        const parentId = task.input.parentTaskId;
        if (typeof parentId !== "string") continue;
        const parent = tasks.get(parentId);
        if (parent && isTerminal(parent.status)) continue;
        waiting.add(parentId);
      }
      // The bot relays these questions while its workers wait for their answers.
      if (waiting.size > 0) {
        for (const task of tasks.values()) {
          if (task.taskType === BOT_SESSION_TASK_TYPE && !isTerminal(task.status))
            waiting.add(task.taskId);
        }
      }
      setSnapshot({ chatId, waiting });
    });
  }, [client, chatId]);
  return snapshot?.chatId === chatId ? (snapshot?.waiting ?? new Set()) : new Set();
}
