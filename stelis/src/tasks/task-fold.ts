// Run state as a fold over the lifecycle events; there is no runs table. The
// pure fold and nothing else: the live board that replays it lives beside this
// file, and a browser folding the same log through `stelisjs/react` loads
// this module alone.

import type { Envelope } from "../event-store/event.js";
import { RunFailed, RunStarted, RunSucceeded } from "../stelisEvents.js";

export type TaskStatus = "running" | "succeeded" | "failed";

// The folded state of a single run: everything derivable from its lifecycle
// events. Immutable: the fold replaces a run's entry rather than mutating it.
export interface TaskState {
  taskId: string;
  taskType: string;
  input: Record<string, unknown>;
  workflowId?: string;
  correlationId: string;
  startedAt: Date;
  // Global log position of the start event, the board's ordering key.
  startedPosition: number;
  status: TaskStatus;
  // Payload of the terminal event, present once the run is succeeded/failed.
  data?: Record<string, unknown>;
}

// The whole board: taskId → state. The fold's accumulator.
export type TaskMap = ReadonlyMap<string, TaskState>;

// Called when the fold ignores an event it can't apply (unknown run, invalid
// transition). Injected rather than hardcoded so hosts choose where warnings go.
export type WarningHook = (message: string) => void;

const noop: WarningHook = () => {};

export function isTerminal(status: TaskStatus): status is "succeeded" | "failed" {
  return status === "succeeded" || status === "failed";
}

// Applies one lifecycle event to the board, returning the next board. Pure and
// total: events for unknown runs or invalid transitions are ignored (routed to
// `warn`) and non-lifecycle events pass through untouched, so a full replay
// never throws.
export function foldTask(state: TaskMap, event: Envelope, warn: WarningHook = noop): TaskMap {
  if (RunStarted.is(event)) {
    const { taskId } = event.payload;
    if (state.has(taskId)) {
      warn(`Ignoring ${event.type} for already-started run "${taskId}".`);
      return state;
    }
    return replace(state, {
      taskId,
      taskType: event.payload.taskType,
      input: event.payload.input,
      workflowId: event.workflowId,
      correlationId: event.correlationId,
      startedAt: event.timestamp,
      startedPosition: event.position,
      status: "running",
    });
  }

  // Double completion is ignored.
  if (RunSucceeded.is(event)) {
    return transition(state, event, event.payload.taskId, warn, (task) => ({
      ...task,
      status: "succeeded",
      data: event.payload.data,
    }));
  }

  if (RunFailed.is(event)) {
    return transition(state, event, event.payload.taskId, warn, (task) => ({
      ...task,
      status: "failed",
      data: event.payload.data,
    }));
  }

  return state;
}

// Applies `update` to a known, running run. Unknown or already-terminal runs
// are ignored with a warning.
function transition(
  state: TaskMap,
  event: Envelope,
  taskId: string,
  warn: WarningHook,
  update: (task: TaskState) => TaskState,
): TaskMap {
  const task = state.get(taskId);
  if (task === undefined) {
    warn(`Ignoring ${event.type} for unknown run "${taskId}".`);
    return state;
  }
  if (isTerminal(task.status)) {
    warn(`Ignoring ${event.type} for already-terminal run "${taskId}" (${task.status}).`);
    return state;
  }
  const next = update(task);
  return next === task ? state : replace(state, next);
}

function replace(state: TaskMap, task: TaskState): TaskMap {
  const next = new Map(state);
  next.set(task.taskId, task);
  return next;
}
