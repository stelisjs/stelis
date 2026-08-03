// Task state as a fold over the lifecycle events — there is no tasks table. The
// pure fold and nothing else: the live board that replays it lives beside this
// file, and a browser folding the same log through `event-orchid/react` loads
// this module alone.

import type { Envelope } from "../event-store/event.js";
import {
  TaskClaimed,
  TaskDispatched,
  TaskFailed,
  TaskReleased,
  TaskSucceeded,
} from "../orchidEvents.js";

export type TaskStatus = "pending" | "running" | "succeeded" | "failed";

// The folded state of a single task: everything derivable from its lifecycle
// events. Immutable — the fold replaces a task's entry rather than mutating it.
export interface TaskState {
  taskId: string;
  taskType: string;
  input: Record<string, unknown>;
  pipelineId?: string;
  correlationId: string;
  dispatchedAt: Date;
  // Global log position of the dispatch event — the FIFO ordering key.
  dispatchPosition: number;
  status: TaskStatus;
  // Origin of the claim event, present once the task has been claimed. A claim
  // from a launched worker carries `launch:<entry>` and one from a task session
  // `session:<taskId>`, which is what lets a dashboard link the task to the
  // terminal working it.
  claimedBy?: string;
  // Payload of the terminal event, present once the task is succeeded/failed.
  data?: Record<string, unknown>;
}

// The whole board: taskId → state. The fold's accumulator.
export type TaskMap = ReadonlyMap<string, TaskState>;

// Called when the fold ignores an event it can't apply (unknown task, invalid
// transition). Injected rather than hardcoded so hosts choose where warnings go.
export type WarningHook = (message: string) => void;

const noop: WarningHook = () => {};

export function isTerminal(status: TaskStatus): status is "succeeded" | "failed" {
  return status === "succeeded" || status === "failed";
}

// Applies one lifecycle event to the board, returning the next board. Pure and
// total: events for unknown tasks or invalid transitions are ignored (routed to
// `warn`) and non-lifecycle events pass through untouched, so a full replay
// never throws.
export function foldTask(
  state: TaskMap,
  event: Envelope,
  warn: WarningHook = noop,
): TaskMap {
  if (TaskDispatched.is(event)) {
    const { taskId } = event.payload;
    if (state.has(taskId)) {
      warn(`Ignoring ${event.type} for already-dispatched task "${taskId}".`);
      return state;
    }
    return replace(state, {
      taskId,
      taskType: event.payload.taskType,
      input: event.payload.input,
      pipelineId: event.pipelineId,
      correlationId: event.correlationId,
      dispatchedAt: event.timestamp,
      dispatchPosition: event.position,
      status: "pending",
    });
  }

  if (TaskClaimed.is(event)) {
    return transition(state, event, event.payload.taskId, warn, (task) => {
      if (task.status !== "pending") {
        warn(
          `Ignoring ${event.type} for task "${task.taskId}": not pending (${task.status}).`,
        );
        return task;
      }
      return { ...task, status: "running", claimedBy: event.origin };
    });
  }

  // The claim given back without an outcome: pending again, and the claim gone.
  if (TaskReleased.is(event)) {
    return transition(state, event, event.payload.taskId, warn, (task) => {
      if (task.status !== "running") {
        warn(
          `Ignoring ${event.type} for task "${task.taskId}": not running (${task.status}).`,
        );
        return task;
      }
      const { claimedBy: _released, ...rest } = task;
      return { ...rest, status: "pending" };
    });
  }

  // Terminal events fold from any non-terminal state; double completion is
  // ignored.
  if (TaskSucceeded.is(event)) {
    return transition(state, event, event.payload.taskId, warn, (task) => ({
      ...task,
      status: "succeeded",
      data: event.payload.data,
    }));
  }

  if (TaskFailed.is(event)) {
    return transition(state, event, event.payload.taskId, warn, (task) => ({
      ...task,
      status: "failed",
      data: event.payload.data,
    }));
  }

  return state;
}

// Applies `update` to a known, non-terminal task. Unknown or already-terminal
// tasks are ignored with a warning.
function transition(
  state: TaskMap,
  event: Envelope,
  taskId: string,
  warn: WarningHook,
  update: (task: TaskState) => TaskState,
): TaskMap {
  const task = state.get(taskId);
  if (task === undefined) {
    warn(`Ignoring ${event.type} for unknown task "${taskId}".`);
    return state;
  }
  if (isTerminal(task.status)) {
    warn(
      `Ignoring ${event.type} for already-terminal task "${taskId}" (${task.status}).`,
    );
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
