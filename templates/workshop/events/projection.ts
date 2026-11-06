import { eventUnion, projection } from "stelisjs/events";
import type { z } from "zod";
import {
  CommitExited,
  CommitRunStarted,
  CommitStarted,
  ImplementationExited,
  ImplementationReopened,
  ImplementationRunStarted,
  ImplementationStarted,
  MergeFailed,
  PreviewExited,
  PreviewRunStarted,
  PreviewStarted,
  TaskCommitted,
  TaskCreated,
  TaskDeleted,
  TaskMerged,
  TaskWritten,
} from "./events.ts";

export const TaskEvent = eventUnion(
  TaskCreated,
  TaskWritten,
  ImplementationStarted,
  ImplementationReopened,
  ImplementationRunStarted,
  ImplementationExited,
  PreviewStarted,
  PreviewRunStarted,
  PreviewExited,
  CommitStarted,
  CommitRunStarted,
  CommitExited,
  TaskCommitted,
  TaskMerged,
  MergeFailed,
  TaskDeleted,
);
export type TaskEvent = z.infer<typeof TaskEvent>;

export type TaskStatus =
  | "new"
  | "implementing"
  | "implemented"
  | "previewing"
  | "committing"
  | "merging"
  | "merged";

export interface Preview {
  runId?: string;
  finished?: boolean;
  exitCode?: number;
  reason?: string;
}

export interface Commit {
  runId?: string;
  sessionId?: string;
  finished?: boolean;
  exitCode?: number;
  reason?: string;
  sha?: string;
  merged?: string;
}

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
  finished?: boolean;
  exitCode?: number;
  reason?: string;
  preview?: Preview;
  commit?: Commit;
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
    case "TaskWritten": {
      const { taskId, prompt, title } = event.payload;
      return update(state, taskId, (task) => ({ ...task, prompt, title }));
    }
    case "ImplementationStarted": {
      const { taskId, startedAt: _, ...started } = event.payload;
      return update(state, taskId, (task) => ({ ...task, ...started, status: "implementing" }));
    }
    case "ImplementationReopened": {
      const { taskId } = event.payload;
      return update(state, taskId, (task) => ({
        ...task,
        status: "implementing",
        runId: undefined,
        finished: undefined,
        exitCode: undefined,
        reason: undefined,
        preview: undefined,
        commit: undefined,
      }));
    }
    case "ImplementationRunStarted": {
      const { taskId, runId, sessionId } = event.payload;
      return update(state, taskId, (task) => ({ ...task, runId, sessionId }));
    }
    case "ImplementationExited": {
      const { taskId, finished, exitCode, reason } = event.payload;
      return update(state, taskId, (task) => ({
        ...task,
        status: "implemented",
        finished,
        exitCode,
        reason,
      }));
    }
    case "PreviewStarted": {
      const { taskId } = event.payload;
      return update(state, taskId, (task) => ({ ...task, status: "previewing", preview: {} }));
    }
    case "PreviewRunStarted": {
      const { taskId, runId } = event.payload;
      return update(state, taskId, (task) => ({ ...task, preview: { runId } }));
    }
    case "PreviewExited": {
      const { taskId, finished, exitCode, reason } = event.payload;
      return update(state, taskId, (task) => ({
        ...task,
        status: "implemented",
        preview: { ...task.preview, finished, exitCode, reason },
      }));
    }
    case "CommitStarted": {
      const { taskId } = event.payload;
      return update(state, taskId, (task) => ({ ...task, status: "committing", commit: {} }));
    }
    case "CommitRunStarted": {
      const { taskId, runId, sessionId } = event.payload;
      return update(state, taskId, (task) => ({ ...task, commit: { runId, sessionId } }));
    }
    case "CommitExited": {
      const { taskId, finished, exitCode, reason } = event.payload;
      return update(state, taskId, (task) => ({
        ...task,
        status: finished ? "merging" : "implemented",
        commit: { ...task.commit, finished, exitCode, reason },
      }));
    }
    case "TaskCommitted": {
      const { taskId, sha } = event.payload;
      return update(state, taskId, (task) => ({ ...task, commit: { ...task.commit, sha } }));
    }
    case "TaskMerged": {
      const { taskId, sha } = event.payload;
      return update(state, taskId, (task) => ({
        ...task,
        status: "merged",
        commit: { ...task.commit, merged: sha },
      }));
    }
    case "MergeFailed": {
      const { taskId, reason } = event.payload;
      return update(state, taskId, (task) => ({
        ...task,
        status: "implemented",
        commit: { ...task.commit, reason },
      }));
    }
    case "TaskDeleted": {
      const { [event.payload.taskId]: _, ...rest } = state.tasks;
      return { tasks: rest };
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
