// The live run board: the pure fold (see `task-fold.ts`) replayed at boot and
// kept current from the log's live tail.

import type { Envelope } from "../event-store/event.js";
import type { EventLog } from "../event-store/event-log.js";
import { RUN_LIFECYCLE_EVENT_TYPES } from "../stelisEvents.js";
import { foldTask, type TaskMap, type TaskState, type WarningHook } from "./task-fold.js";
import { reason } from "../client/http.js";

// The fold every task view is built on, re-exported so a host that has a board
// does not need both modules.
export { foldTask, isTerminal } from "./task-fold.js";
export type { TaskMap, TaskState, TaskStatus, WarningHook } from "./task-fold.js";

const noop: WarningHook = () => {};

export interface TaskBoardOptions {
  log: EventLog;
  // Where fold warnings go. Defaults to a no-op.
  warn?: WarningHook;
}

/**
 * The live run board: a fold over the log's lifecycle events. Replayed from
 * history at boot, then kept current from the log's live tail.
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

    for await (const event of this.#log.read({ types: [...RUN_LIFECYCLE_EVENT_TYPES] })) {
      this.#apply(event);
    }

    void this.#follow(controller.signal).catch((err: unknown) => {
      this.#warn(`TaskBoard live tail stopped: ${reason(err)}`);
    });
  }

  async #follow(signal: AbortSignal): Promise<void> {
    const events = this.#log.readThenLive({
      types: [...RUN_LIFECYCLE_EVENT_TYPES],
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

  // All runs in the order they started.
  all(): TaskState[] {
    return [...this.#tasks.values()].sort((a, b) => a.startedPosition - b.startedPosition);
  }
}
