import { eventUnion, RunStarted } from "stelisjs/events";
import type { z } from "zod";
import {
  CommandFailed,
  ErrorDismissed,
  RepositoryRead,
  TaskSelected,
  TaskViewClosed,
} from "../../events/events.ts";
import type { ClaudeOptions, Repository } from "../../events/schema.ts";
import { initial as noTasks, reduceTasks, TaskEvent, type Tasks } from "../../events/projection.ts";

export const StoreEvent = eventUnion(
  TaskEvent,
  RunStarted,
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
  claude: ClaudeOptions;
}

export const initial: State = { ...noTasks(), runs: {}, claude: {} };

const TASK_TYPES = new Set(TaskEvent.events.map((def) => def.name));

export function reduce(state: State, event: StoreEvent): State {
  const next = TASK_TYPES.has(event.type)
    ? { ...state, ...reduceTasks(state, event as TaskEvent) }
    : state;
  switch (event.type) {
    case "ImplementationStarted":
      return { ...next, claude: event.payload.claude };
    case "TaskDeleted":
      return event.payload.taskId === state.selected ? { ...next, selected: undefined } : next;
    case "stelis.RunStarted":
      return { ...next, runs: { ...next.runs, [event.payload.runId]: "running" } };
    case "stelis.RunSucceeded":
    case "stelis.RunFailed":
      return next.runs[event.payload.runId]
        ? { ...next, runs: { ...next.runs, [event.payload.runId]: "exited" } }
        : next;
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
      return next;
  }
}
