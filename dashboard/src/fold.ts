// What the dashboard knows, as a fold over the log: the task board (the same
// `foldTask` the server replays), the checkpoints taken around each task, and
// the events themselves, which the log view tails and the lineage walk reads.
//
// Everything else a view shows is derived from this state rather than folded
// into it — an ask's story, a task's asks, an event's lineage. Nothing here
// touches the network or React, so it is all testable as the pure function it is.

import type { z } from "zod";
import {
  ASK_TASK_TYPE,
  CodeCheckpointed,
  foldTask,
  isTerminal,
  type Envelope,
  type TaskMap,
  type TaskState,
} from "event-orchid/react";

export type CheckpointEvent = Envelope<z.infer<typeof CodeCheckpointed.schema>>;

export interface DashboardState {
  tasks: TaskMap;
  // In log order. Copied on each fold, like the task map is — a localhost log is
  // the bound, and a windowed tail is the way out if that stops being true.
  events: readonly Envelope[];
  // taskId → its checkpoints, in the order they were taken.
  checkpoints: ReadonlyMap<string, readonly CheckpointEvent[]>;
}

export const emptyDashboard: DashboardState = {
  tasks: new Map(),
  events: [],
  checkpoints: new Map(),
};

export function foldDashboard(state: DashboardState, event: Envelope): DashboardState {
  return {
    tasks: foldTask(state.tasks, event),
    events: [...state.events, event],
    checkpoints: CodeCheckpointed.is(event)
      ? withCheckpoint(state.checkpoints, event)
      : state.checkpoints,
  };
}

function withCheckpoint(
  checkpoints: DashboardState["checkpoints"],
  event: CheckpointEvent,
): DashboardState["checkpoints"] {
  const { taskId } = event.payload;
  const next = new Map(checkpoints);
  next.set(taskId, [...(checkpoints.get(taskId) ?? []), event]);
  return next;
}

// A pending ask, and everything derived from the projection that the human
// answering it would otherwise have to be told: the questions, and — once it is
// closed — what was answered or why it was abandoned.
export interface Ask {
  task: TaskState;
  parentTaskId: string;
  questions: Record<string, string>;
  answers?: Record<string, string>;
  abandonedReason?: string;
}

export function isAsk(task: TaskState): boolean {
  return task.taskType === ASK_TASK_TYPE;
}

// Tasks in dispatch order, which is the order a claim would take them in.
export function allTasks(state: DashboardState): TaskState[] {
  return [...state.tasks.values()].sort((a, b) => a.dispatchPosition - b.dispatchPosition);
}

// The tasks the task list shows: everything that is not an ask, since an ask is
// rendered as a question against the task that raised it.
export function listedTasks(state: DashboardState): TaskState[] {
  return allTasks(state).filter((task) => !isAsk(task));
}

export function asAsk(task: TaskState): Ask {
  const answers = task.status === "succeeded" ? stringRecord(task.data?.answers) : undefined;
  const reason = task.status === "failed" ? task.data?.reason : undefined;
  return {
    task,
    parentTaskId: String(task.input.parentTaskId ?? ""),
    questions: stringRecord(task.input.questions) ?? {},
    answers,
    abandonedReason: typeof reason === "string" ? reason : undefined,
  };
}

// Every ask raised against a task, oldest first: the earlier questions and their
// answers are the background to the one still open.
export function asksFor(state: DashboardState, parentTaskId: string): Ask[] {
  return allTasks(state)
    .filter((task) => isAsk(task) && task.input.parentTaskId === parentTaskId)
    .map(asAsk);
}

// The asks waiting on a human, oldest first.
export function openAsks(state: DashboardState): Ask[] {
  return allTasks(state)
    .filter((task) => isAsk(task) && !isTerminal(task.status))
    .map(asAsk);
}

// The tasks with a question open against them, so the task list can say a task is
// waiting on a human without a task status that means it.
export function tasksAwaitingAnswers(state: DashboardState): Set<string> {
  return new Set(openAsks(state).map((ask) => ask.parentTaskId));
}

// One task's runs — its dispatches — counted by where they stand. Queued is a
// run still pending: dispatched, not yet claimed.
export interface RunCounts {
  total: number;
  queued: number;
  running: number;
}

export const zeroRunCounts: RunCounts = { total: 0, queued: 0, running: 0 };

// Task type → the counts of its runs. Asks stay out, as they do off the run
// list: they are runs of a system task, not of anything the config declares.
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

// An event's story: the causation chain from the root down to it, then everything
// else sharing its correlation. Both are what makes a lone outcome event
// readable — the dispatch that caused it and the trigger that started it all.
export interface Lineage {
  causation: Envelope[];
  correlated: Envelope[];
}

export function lineageOf(state: DashboardState, event: Envelope): Lineage {
  const byId = new Map(state.events.map((e) => [e.id, e]));
  const causation: Envelope[] = [];
  let current: Envelope | undefined = event;
  // A cycle cannot happen in a log that only ever cites earlier events, but a
  // truncated or hand-seeded history can repeat an id — and this walk runs on
  // every expand.
  const seen = new Set<string>();
  while (current !== undefined && !seen.has(current.id)) {
    seen.add(current.id);
    causation.unshift(current);
    current = current.causationId === undefined ? undefined : byId.get(current.causationId);
  }
  return {
    causation,
    correlated: state.events.filter((e) => e.correlationId === event.correlationId),
  };
}

function stringRecord(value: unknown): Record<string, string> | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const entries = Object.entries(value as Record<string, unknown>);
  if (!entries.every(([, v]) => typeof v === "string")) return undefined;
  return Object.fromEntries(entries) as Record<string, string>;
}
