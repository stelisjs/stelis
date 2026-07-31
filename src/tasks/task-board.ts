// The live task board: the pure fold (see `task-fold.ts`) replayed at boot and
// kept current from the log's live tail, plus the queries `orchid tasks` and
// claim selection read it through.

import { isDeepStrictEqual } from "node:util";
import type { Envelope } from "../event-store/event.js";
import type { EventLog } from "../event-store/event-log.js";
import { TASK_LIFECYCLE_EVENT_TYPES } from "../orchidEvents.js";
import { foldTask, type TaskMap, type TaskState, type WarningHook } from "./task-fold.js";

// The fold every task view is built on, re-exported so a host that has a board
// does not need both modules.
export { foldTask, isTerminal } from "./task-fold.js";
export type { TaskMap, TaskState, TaskStatus, WarningHook } from "./task-fold.js";

const noop: WarningHook = () => {};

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
  readonly #listeners = new Set<() => void>();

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
    this.#notify();
  }

  #notify(): void {
    for (const listener of this.#listeners) {
      try {
        listener();
      } catch (err) {
        // A listener is a waiter's business, not the fold's: the live tail has to
        // keep folding whatever one of them does.
        this.#warn(
          `TaskBoard listener threw: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }

  // Called after every folded event; the listener re-reads the board rather than
  // being told what changed, so a query is the only thing that decides what it
  // was waiting for. Returns the function that removes it.
  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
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
