import { eventUnion, projection } from "stelisjs/events";
import type { z } from "zod";
import {
  ImplementationExited,
  ImplementationReopened,
  ImplementationRunStarted,
  ImplementationStarted,
  TaskCreated,
} from "./events.ts";

export const TaskEvent = eventUnion(
  TaskCreated,
  ImplementationStarted,
  ImplementationReopened,
  ImplementationRunStarted,
  ImplementationExited,
);
export type TaskEvent = z.infer<typeof TaskEvent>;

export type TaskStatus = "new" | "implementing" | "done";

export interface Task {
  taskId: string;
  createdAt: string;
  status: TaskStatus;
  title: string;
  prompt: string;
  branch?: string;
  worktree?: string;
  base?: string;
  runId?: string;
  sessionId?: string;
  exitCode?: number;
  reason?: string;
}

export interface Tasks {
  tasks: Record<string, Task>;
}

export const initial = (): Tasks => ({ tasks: {} });

function update(state: Tasks, taskId: string, change: (task: Task) => Task): Tasks {
  const task = state.tasks[taskId];
  return task ? { tasks: { ...state.tasks, [taskId]: change(task) } } : state;
}

export function reduceTasks(state: Tasks, event: TaskEvent): Tasks {
  switch (event.type) {
    case "TaskCreated": {
      const { taskId, createdAt } = event.payload;
      const task: Task = { taskId, createdAt, status: "new", title: "", prompt: "" };
      return { tasks: { ...state.tasks, [taskId]: task } };
    }
    case "ImplementationStarted": {
      const { taskId, startedAt: _, ...started } = event.payload;
      return update(state, taskId, (task) => ({ ...task, ...started, status: "implementing" }));
    }
    case "ImplementationReopened": {
      const { taskId } = event.payload;
      return update(state, taskId, ({ runId: _, exitCode: __, reason: ___, ...task }) => ({
        ...task,
        status: "implementing",
      }));
    }
    case "ImplementationRunStarted": {
      const { taskId, runId, sessionId } = event.payload;
      return update(state, taskId, (task) => ({ ...task, runId, sessionId }));
    }
    case "ImplementationExited": {
      const { taskId, exitCode, reason } = event.payload;
      return update(state, taskId, (task) => ({ ...task, status: "done", exitCode, reason }));
    }
  }
}

export const tasks = projection(TaskEvent, { initial, reduce: reduceTasks });

export function findTask(state: Tasks, taskId: string): Task {
  const task = state.tasks[taskId];
  if (!task) throw new Error(`There is no task ${taskId}.`);
  return task;
}

export const byCreation = (a: Task, b: Task) => a.createdAt.localeCompare(b.createdAt);
