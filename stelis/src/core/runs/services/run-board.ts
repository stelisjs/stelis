import type { Envelope } from "../../eventsourcing/definitions/event.js";
import type { EventLog } from "../../eventsourcing/services/event-log.js";
import { RUN_LIFECYCLE_EVENT_TYPES } from "../../system/events/stelis-events.js";
import {
  foldRun,
  type RunMap,
  type RunState,
  type WarningHook,
} from "../projections/run-fold.js";
import { reason } from "../../../shared/reason.js";

const noop: WarningHook = () => {};

export interface RunBoardOptions {
  log: EventLog;
  warn?: WarningHook;
}

/**
 * The live run board: a fold over the log's lifecycle events. Replayed from
 * history at boot, then kept current from the log's live tail.
 */
export class RunBoard {
  readonly #log: EventLog;
  readonly #warn: WarningHook;
  #runs: RunMap = new Map();
  #lastFoldedPosition = 0;
  #controller: AbortController | undefined;
  readonly #listeners = new Set<() => void>();

  constructor(options: RunBoardOptions) {
    this.#log = options.log;
    this.#warn = options.warn ?? noop;
  }

  #apply(event: Envelope): void {
    if (event.position <= this.#lastFoldedPosition) {
      return;
    }
    this.#lastFoldedPosition = event.position;
    this.#runs = foldRun(this.#runs, event, this.#warn);
    for (const listener of this.#listeners) {
      listener();
    }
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
      throw new Error("RunBoard is already started.");
    }
    const controller = new AbortController();
    this.#controller = controller;
    if (signal) {
      if (signal.aborted) {
        controller.abort();
      } else {
        signal.addEventListener("abort", () => controller.abort(), {
          once: true,
        });
      }
    }

    for await (const event of this.#log.read({
      types: [...RUN_LIFECYCLE_EVENT_TYPES],
    })) {
      this.#apply(event);
    }

    void this.#follow(controller.signal).catch((err: unknown) => {
      this.#warn(`RunBoard live tail stopped: ${reason(err)}`);
    });
  }

  async #follow(signal: AbortSignal): Promise<void> {
    const events = this.#log.readThenLive({
      types: [...RUN_LIFECYCLE_EVENT_TYPES],
      fromPosition: this.#lastFoldedPosition,
      signal,
    });
    for await (const event of events) {
      this.#apply(event);
    }
  }

  stop(): void {
    this.#controller?.abort();
    this.#controller = undefined;
  }

  get(runId: string): RunState | undefined {
    return this.#runs.get(runId);
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  all(): RunState[] {
    return [...this.#runs.values()].sort(
      (a, b) => a.startedPosition - b.startedPosition,
    );
  }
}
