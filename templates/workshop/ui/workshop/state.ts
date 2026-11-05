import { eventUnion, RunFailed, RunStarted, RunSucceeded } from "stelisjs/events";
import type { z } from "zod";
import {
  CommandFailed,
  ErrorDismissed,
  RepositoryRead,
  TaskSelected,
  TaskViewClosed,
} from "../../events/events.ts";
import type { Repository } from "../../events/schema.ts";
import { initial as noTasks, reduceTasks, TaskEvent, type Tasks } from "../../events/projection.ts";

export const StoreEvent = eventUnion(
  TaskEvent,
  RunStarted,
  RunSucceeded,
  RunFailed,
  RepositoryRead,
  TaskSelected,
  TaskViewClosed,
  CommandFailed,
  ErrorDismissed,
);
export type StoreEvent = z.infer<typeof StoreEvent>;

export type RunStatus = "running" | "exited";

export interface State extends Tasks {
  runs: Record<string, RunStatus>;
  repository?: Repository;
  selected?: string;
  error?: string;
}

export const initial: State = { ...noTasks(), runs: {} };

const TASK_TYPES = new Set(TaskEvent.events.map((def) => def.name));

export function reduce(state: State, event: StoreEvent): State {
  if (TASK_TYPES.has(event.type)) {
    const next = { ...state, ...reduceTasks(state, event as TaskEvent) };
    const closed = event.type === "TaskDeleted" && event.payload.taskId === state.selected;
    return closed ? { ...next, selected: undefined } : next;
  }
  switch (event.type) {
    case "stelis.RunStarted":
      return { ...state, runs: { ...state.runs, [event.payload.runId]: "running" } };
    case "stelis.RunSucceeded":
    case "stelis.RunFailed":
      return state.runs[event.payload.runId]
        ? { ...state, runs: { ...state.runs, [event.payload.runId]: "exited" } }
        : state;
    case "RepositoryRead":
      return { ...state, repository: event.payload };
    case "TaskSelected":
      return { ...state, selected: event.payload.taskId };
    case "TaskViewClosed":
      return { ...state, selected: undefined };
    case "CommandFailed":
      return { ...state, error: event.payload.reason };
    case "ErrorDismissed":
      return { ...state, error: undefined };
    default:
      return state;
  }
}
