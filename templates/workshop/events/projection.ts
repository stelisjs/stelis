import { eventUnion, projection, RunFailed, RunSucceeded } from "stelisjs/events";
import type { z } from "zod";
import type { ClaudeOptions } from "./schema.ts";
import {
  CommitRejected,
  CommitRunStarted,
  CommitStarted,
  ImplementationReopened,
  ImplementationRunStarted,
  ImplementationStarted,
  MergeFailed,
  MergeRunStarted,
  MergeStarted,
  PreviewRunStarted,
  PreviewStarted,
  RebaseAborted,
  RebaseRunStarted,
  RebaseStarted,
  ResolutionStarted,
  ResolverRunStarted,
  TaskCommitted,
  TaskCreated,
  TaskDeleted,
  TaskMerged,
  TaskRebased,
  TaskWritten,
  TurnEnded,
} from "./events.ts";

export const TaskEvent = eventUnion(
  TaskCreated,
  TaskWritten,
  ImplementationStarted,
  ImplementationReopened,
  ImplementationRunStarted,
  PreviewStarted,
  PreviewRunStarted,
  RebaseStarted,
  RebaseRunStarted,
  ResolutionStarted,
  ResolverRunStarted,
  TaskRebased,
  RebaseAborted,
  CommitStarted,
  CommitRunStarted,
  TaskCommitted,
  CommitRejected,
  MergeStarted,
  MergeRunStarted,
  TaskMerged,
  MergeFailed,
  TurnEnded,
  TaskDeleted,
  RunSucceeded,
  RunFailed,
);
export type TaskEvent = z.infer<typeof TaskEvent>;

export type TaskStatus =
  | "new"
  | "implementing"
  | "implemented"
  | "rebasing"
  | "resolving"
  | "committing"
  | "merging"
  | "merged";

export interface Exit {
  finished?: boolean;
  exitCode?: number;
  reason?: string;
}

export interface Preview extends Exit {
  runId?: string;
  running: boolean;
}

export interface Session {
  runId?: string;
  exit?: Exit;
}

export interface Claude extends Session {
  sessionId?: string;
}

export interface Rebase extends Session {
  onto: string;
  sha?: string;
  reason?: string;
  resolver?: Claude;
}

export interface Commit extends Claude {
  sha?: string;
  rejected?: string;
}

export interface Merge extends Session {
  into?: string;
  head?: string;
  sha?: string;
  reason?: string;
}

export interface Task extends Session {
  taskId: string;
  createdAt: string;
  status: TaskStatus;
  title: string;
  prompt: string;
  parent?: string;
  branch?: string;
  worktree?: string;
  base?: string;
  claude?: ClaudeOptions;
  sessionId?: string;
  finished?: boolean;
  preview?: Preview;
  rebase?: Rebase;
  commit?: Commit;
  merge?: Merge;
}

export interface Tasks {
  tasks: Record<string, Task>;
}

export const initial = (): Tasks => ({ tasks: {} });

function update(state: Tasks, taskId: string, change: (task: Task) => Task): Tasks {
  const task = state.tasks[taskId];
  return task ? { tasks: { ...state.tasks, [taskId]: change(task) } } : state;
}

const rebaseWith = (task: Task, change: Partial<Rebase>): Task =>
  task.rebase ? { ...task, rebase: { ...task.rebase, ...change } } : task;

export const openClaude = (session: Session | undefined) =>
  session?.exit === undefined ? session?.runId : undefined;

export function runsOf(task: Task): string[] {
  return [
    openClaude(task),
    task.preview?.running ? task.preview.runId : undefined,
    task.status === "rebasing" ? task.rebase?.runId : undefined,
    openClaude(task.rebase?.resolver),
    openClaude(task.commit),
    task.status === "merging" ? task.merge?.runId : undefined,
  ].filter((runId) => runId !== undefined);
}

function exited(task: Task, runId: string, exit: Exit): Task {
  if (task.runId === runId)
    return {
      ...task,
      status: task.status === "implementing" ? "implemented" : task.status,
      finished: task.finished || exit.finished,
      exit,
    };
  if (task.preview?.runId === runId)
    return { ...task, preview: { ...task.preview, running: false, ...exit } };
  const { rebase } = task;
  if (rebase?.runId === runId)
    return {
      ...task,
      status: task.status === "rebasing" ? "implemented" : task.status,
      rebase: { ...rebase, exit },
    };
  if (rebase?.resolver?.runId === runId)
    return rebaseWith(task, { resolver: { ...rebase.resolver, exit } });
  if (task.merge?.runId === runId)
    return {
      ...task,
      status: task.status === "merging" ? "implemented" : task.status,
      merge: { ...task.merge, exit },
    };
  return {
    ...task,
    status: task.status === "committing" ? "implemented" : task.status,
    commit: { ...task.commit, exit },
  };
}

export function reduceTasks(state: Tasks, event: TaskEvent): Tasks {
  switch (event.type) {
    case "TaskCreated": {
      const task: Task = { ...event.payload, status: "new", title: "", prompt: "" };
      return { tasks: { ...state.tasks, [task.taskId]: task } };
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
        exit: undefined,
        rebase: undefined,
        merge: undefined,
      }));
    }
    case "ImplementationRunStarted": {
      const { taskId, runId, sessionId } = event.payload;
      return update(state, taskId, (task) => ({ ...task, runId, sessionId }));
    }
    case "PreviewStarted": {
      const { taskId } = event.payload;
      return update(state, taskId, (task) => ({ ...task, preview: { running: true } }));
    }
    case "PreviewRunStarted": {
      const { taskId, runId } = event.payload;
      return update(state, taskId, (task) => ({ ...task, preview: { runId, running: true } }));
    }
    case "RebaseStarted": {
      const { taskId, onto } = event.payload;
      return update(state, taskId, (task) => ({ ...task, status: "rebasing", rebase: { onto } }));
    }
    case "RebaseRunStarted": {
      const { taskId, runId } = event.payload;
      return update(state, taskId, (task) => rebaseWith(task, { runId }));
    }
    case "ResolutionStarted": {
      const { taskId } = event.payload;
      return update(state, taskId, (task) =>
        rebaseWith({ ...task, status: "resolving" }, { resolver: {} }),
      );
    }
    case "ResolverRunStarted": {
      const { taskId, runId, sessionId } = event.payload;
      return update(state, taskId, (task) => rebaseWith(task, { resolver: { runId, sessionId } }));
    }
    case "TaskRebased": {
      const { taskId, onto, base, sha } = event.payload;
      return update(state, taskId, (task) =>
        rebaseWith({ ...task, status: "implemented", base }, { onto, sha, reason: undefined }),
      );
    }
    case "RebaseAborted": {
      const { taskId, reason } = event.payload;
      return update(state, taskId, (task) =>
        rebaseWith({ ...task, status: "implemented" }, { sha: undefined, reason }),
      );
    }
    case "CommitStarted": {
      const { taskId } = event.payload;
      return update(state, taskId, (task) => ({ ...task, status: "committing", commit: {} }));
    }
    case "CommitRunStarted": {
      const { taskId, runId, sessionId } = event.payload;
      return update(state, taskId, (task) => ({ ...task, commit: { runId, sessionId } }));
    }
    case "TaskCommitted": {
      const { taskId, sha } = event.payload;
      return update(state, taskId, (task) => ({ ...task, commit: { ...task.commit, sha } }));
    }
    case "CommitRejected": {
      const { taskId, output } = event.payload;
      return update(state, taskId, (task) => ({
        ...task,
        commit: { ...task.commit, rejected: output },
      }));
    }
    case "MergeStarted": {
      const { taskId, into } = event.payload;
      return update(state, taskId, (task) => ({ ...task, status: "merging", merge: { into } }));
    }
    case "MergeRunStarted": {
      const { taskId, runId } = event.payload;
      return update(state, taskId, (task) => ({ ...task, merge: { ...task.merge, runId } }));
    }
    case "TaskMerged": {
      const { taskId, head, sha } = event.payload;
      return update(state, taskId, (task) => ({
        ...task,
        status: "merged",
        merge: { ...task.merge, head, sha },
      }));
    }
    case "MergeFailed": {
      const { taskId, reason } = event.payload;
      return update(state, taskId, (task) => ({
        ...task,
        status: "implemented",
        merge: { ...task.merge, reason },
      }));
    }
    case "TurnEnded": {
      const { sessionId } = event.payload;
      const implementing = Object.values(state.tasks).find(
        (task) => task.status === "implementing" && task.sessionId === sessionId,
      );
      return implementing
        ? update(state, implementing.taskId, (task) => ({
            ...task,
            status: "implemented",
            finished: true,
          }))
        : state;
    }
    case "TaskDeleted": {
      const { [event.payload.taskId]: _, ...rest } = state.tasks;
      return { tasks: rest };
    }
    case "stelis.RunSucceeded":
    case "stelis.RunFailed": {
      const { runId, data } = event.payload;
      const exitCode = typeof data["exitCode"] === "number" ? data["exitCode"] : undefined;
      const exit: Exit = {
        finished: event.type === "stelis.RunSucceeded" || exitCode === 0,
        exitCode,
        reason: typeof data["reason"] === "string" ? data["reason"] : undefined,
      };
      const owner = Object.values(state.tasks).find((task) => runsOf(task).includes(runId));
      return owner ? update(state, owner.taskId, (task) => exited(task, runId, exit)) : state;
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

export const subtasksOf = (state: Tasks, taskId: string) =>
  Object.values(state.tasks).filter((task) => task.parent === taskId);

export function mergesInto(
  state: Tasks,
  task: Task,
): { branch: string; checkout: string } | undefined {
  const parent = task.parent ? state.tasks[task.parent] : undefined;
  return parent?.branch && parent.worktree && parent.status !== "merged"
    ? { branch: parent.branch, checkout: parent.worktree }
    : undefined;
}
