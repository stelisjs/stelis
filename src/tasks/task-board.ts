// Task state as a fold over the lifecycle events — there is no tasks table. The
// pure fold, plus the live board that replays it at boot and keeps it current.

import { isDeepStrictEqual } from "node:util";
import type { Envelope } from "../event-store/event.js";
import type { EventLog } from "../event-store/event-log.js";
import {
  TaskClaimed,
  TaskDispatched,
  TaskFailed,
  TaskSucceeded,
  TASK_LIFECYCLE_EVENT_TYPES,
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
      return { ...task, status: "running" };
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

// A query over the board. `fields` matches on task input; `taskType` on the
// registry key recorded at dispatch.
export interface TaskFilter {
  taskType?: string;
  fields?: Record<string, unknown>;
  // strict (default): the task must declare each field with the matching value.
  // lenient: a task passes unless it declares the field with a *different*
  // value — a task whose input omits the field still matches.
  mode?: "strict" | "lenient";
}

function matches(task: TaskState, filter: TaskFilter): boolean {
  if (filter.taskType !== undefined && task.taskType !== filter.taskType) {
    return false;
  }
  const lenient = filter.mode === "lenient";
  for (const [field, value] of Object.entries(filter.fields ?? {})) {
    const declared = Object.hasOwn(task.input, field);
    if (lenient) {
      if (declared && !isDeepStrictEqual(task.input[field], value)) return false;
    } else if (!declared || !isDeepStrictEqual(task.input[field], value)) {
      return false;
    }
  }
  return true;
}

export interface TaskBoardOptions {
  log: EventLog;
  // Where fold warnings go. Defaults to a no-op.
  warn?: WarningHook;
}

/**
 * The live task board: a fold over the log's lifecycle events. Replayed from
 * history at boot, then kept current from the log's live tail. Query helpers
 * back `orchid tasks` and atomic claim selection.
 */
export class TaskBoard {
  readonly #log: EventLog;
  readonly #warn: WarningHook;
  #tasks: TaskMap = new Map();
  // Highest position folded so far; guards the boot-replay/live-tail handover
  // against applying the same event twice.
  #position = 0;
  #controller: AbortController | undefined;

  constructor(options: TaskBoardOptions) {
    this.#log = options.log;
    this.#warn = options.warn ?? noop;
  }

  // Folds a single event, ignoring anything at or before the last folded
  // position so the replay and the live tail can safely overlap.
  #apply(event: Envelope): void {
    if (event.position <= this.#position) return;
    this.#position = event.position;
    this.#tasks = foldTask(this.#tasks, event, this.#warn);
  }

  /**
   * Replays history, then follows the log's live tail. The returned promise
   * resolves once history is folded, so queries are complete from that point;
   * the live tail keeps folding in the background until `stop()` or `signal`
   * aborts. Gap-free: the tail is followed via `readThenLive` resuming from the
   * last replayed position, which subscribes before it reads, so nothing
   * committed during the handover is dropped or double-applied.
   */
  async start(signal?: AbortSignal): Promise<void> {
    if (this.#controller) {
      throw new Error("TaskBoard is already started.");
    }
    const controller = new AbortController();
    this.#controller = controller;
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener("abort", () => controller.abort(), { once: true });
    }

    for await (const event of this.#log.read({ types: [...TASK_LIFECYCLE_EVENT_TYPES] })) {
      this.#apply(event);
    }

    void this.#follow(controller.signal).catch((err: unknown) => {
      this.#warn(
        `TaskBoard live tail stopped: ${err instanceof Error ? err.message : String(err)}`,
      );
    });
  }

  async #follow(signal: AbortSignal): Promise<void> {
    const events = this.#log.readThenLive({
      types: [...TASK_LIFECYCLE_EVENT_TYPES],
      fromPosition: this.#position,
      signal,
    });
    for await (const event of events) {
      this.#apply(event);
    }
  }

  // Stops following the live tail; folded state is retained. The board can be
  // started again afterwards.
  stop(): void {
    this.#controller?.abort();
    this.#controller = undefined;
  }

  get(taskId: string): TaskState | undefined {
    return this.#tasks.get(taskId);
  }

  // All tasks in FIFO (dispatch) order.
  all(): TaskState[] {
    return [...this.#tasks.values()].sort(
      (a, b) => a.dispatchPosition - b.dispatchPosition,
    );
  }

  // Matching tasks in FIFO order. `orchid tasks` and claim selection both read
  // from here; claim takes the first result.
  query(filter: TaskFilter = {}): TaskState[] {
    return this.all().filter((task) => matches(task, filter));
  }
}
