// What the dashboard knows, as a fold over the log: the task board (the same
// `foldTask` the server replays) and the events themselves, which the log view
// tails and the lineage walk reads.
//
// Everything else a view shows is derived from this state rather than folded
// into it: task counts and event lineage. Nothing here
// touches the network or React, so it is all testable as the pure function it is.

import {
  foldTask,
  isReservedEventName,
  type Envelope,
  type TaskMap,
  type TaskState,
} from "stelisjs/react";

export interface DashboardState {
  tasks: TaskMap;
  // In log order. Copied on each fold, like the task map is; a localhost log is
  // the bound, and a windowed tail is the way out if that stops being true.
  events: readonly Envelope[];
}

export const emptyDashboard: DashboardState = {
  tasks: new Map(),
  events: [],
};

export function foldDashboard(state: DashboardState, event: Envelope): DashboardState {
  return {
    tasks: foldTask(state.tasks, event),
    events: [...state.events, event],
  };
}

// Tasks in dispatch order, which is the order a claim would take them in.
export function listedTasks(state: DashboardState): TaskState[] {
  return [...state.tasks.values()].sort((a, b) => a.dispatchPosition - b.dispatchPosition);
}

// One task's runs, its dispatches, counted by where they stand. Queued is a
// run still pending: dispatched, not yet claimed.
export interface RunCounts {
  total: number;
  queued: number;
  running: number;
}

export const zeroRunCounts: RunCounts = { total: 0, queued: 0, running: 0 };

// Task type → the counts of its runs.
export function runCountsByType(state: DashboardState): ReadonlyMap<string, RunCounts> {
  const counts = new Map<string, RunCounts>();
  for (const task of listedTasks(state)) {
    const entry = counts.get(task.taskType) ?? { ...zeroRunCounts };
    entry.total += 1;
    if (task.status === "pending") entry.queued += 1;
    if (task.status === "running") entry.running += 1;
    counts.set(task.taskType, entry);
  }
  return counts;
}

// Task id → how many events the run appended. Lifecycle events carry the same
// task id and are not the run's work.
export function eventCountsByTask(state: DashboardState): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const event of state.events) {
    if (event.taskId === undefined || isReservedEventName(event.type)) continue;
    counts.set(event.taskId, (counts.get(event.taskId) ?? 0) + 1);
  }
  return counts;
}

// An event's story: the causation chain from the root down to it, then everything
// else sharing its correlation. Both are what makes a lone outcome event
// readable: the dispatch that caused it and the trigger that started it all.
export interface Lineage {
  causation: Envelope[];
  correlated: Envelope[];
}

export function causationOf(state: DashboardState, event: Envelope): Envelope[] {
  const byId = new Map(state.events.map((e) => [e.id, e]));
  const causation: Envelope[] = [];
  let current: Envelope | undefined = event;
  // A cycle cannot happen in a log that only ever cites earlier events, but a
  // truncated or hand-seeded history can repeat an id, and this walk runs on
  // every expand.
  const seen = new Set<string>();
  while (current !== undefined && !seen.has(current.id)) {
    seen.add(current.id);
    causation.unshift(current);
    current = current.causationId === undefined ? undefined : byId.get(current.causationId);
  }
  return causation;
}

export function lineageOf(state: DashboardState, event: Envelope): Lineage {
  return {
    causation: causationOf(state, event),
    correlated: state.events.filter((e) => e.correlationId === event.correlationId),
  };
}
