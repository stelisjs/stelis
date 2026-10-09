// The operations behind the run endpoints: listing, waiting on an outcome, and
// the completion sequence. Reads run state from the board, records every
// transition on the log.

import type { z } from "zod";
import {
  CompletionValidationError,
  RunAlreadyTerminal,
  UnknownRun,
  UnregisteredRunType,
} from "./errors.js";
import type { EventLog } from "../event-store/event-log.js";
import { RunCompletionRejected, RunFailed, RunSucceeded } from "../stelisEvents.js";
import { stelisRuns } from "../stelisRuns.js";
import { isTerminal } from "./run-board.js";
import type { RunBoard, RunState } from "./run-board.js";
import { inspectInputSchema, type SchemaInspection } from "./schema-inspection.js";

export interface RunServiceOptions {
  log: EventLog;
  runBoard: RunBoard;
  // Consulted before the run type's own `onSuccess` schema; a run resolving
  // nothing here validates against that type schema as ever.
  successSchemaOf?(runId: string): z.ZodObject | undefined;
}

export interface WaitOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

// A completed run's terminal state plus the data its completion carried.
export interface RunOutcome {
  status: "succeeded" | "failed";
  data: Record<string, unknown>;
}

// The result of a `waitForOutcome`: the run's outcome, or the wait elapsing so a
// long-poll caller can re-enter.
export type WaitResult = RunOutcome | { status: "timeout" };

// What a completion tells its caller: the instance the outcome event was
// addressed to, so a caller that knows which instances are live can report an
// outcome that landed with no actor to receive it.
export interface CompletionResult {
  workflowId?: string;
}

export interface CompletionContract extends SchemaInspection {
  outcome: "success" | "failure";
  event: string;
  validationMode: "merged_input" | "data_only";
  existingInput?: Record<string, unknown>;
}

export interface RunInspection {
  runId: string;
  runType: string;
  status: RunState["status"];
  input: Record<string, unknown>;
  workflowId?: string;
  correlationId: string;
  data?: Record<string, unknown>;
  completion: {
    success: CompletionContract;
    failure: CompletionContract;
  };
}

type Waiter = (result: WaitResult) => void;

const SERVICE_ORIGIN = "server";

/**
 * Server-side run operations: listing, waiting and the completion sequence.
 * Reads state from the live {@link RunBoard} and records transitions on the
 * {@link EventLog}.
 */
export class RunService {
  readonly #log: EventLog;
  readonly #board: RunBoard;

  // Runs whose terminal event has been appended but whose terminal state the
  // fold may not reflect yet. Guards against concurrent double completion, and
  // carries the outcome so a wait entered in that window still resolves.
  readonly #completing = new Map<string, RunOutcome>();
  readonly #waiters = new Map<string, Set<Waiter>>();
  readonly #successSchemaOf: RunServiceOptions["successSchemaOf"];

  constructor(options: RunServiceOptions) {
    this.#log = options.log;
    this.#board = options.runBoard;
    this.#successSchemaOf = options.successSchemaOf;
  }

  // Every run, or every run of `runType`, in the order they started.
  list(runType?: string): RunState[] {
    const all = this.#board.all();
    return runType === undefined ? all : all.filter((run) => run.runType === runType);
  }

  /**
   * The full folded state of one run, whatever its status. Throws
   * {@link UnknownRun} for a run the log has never seen.
   */
  get(runId: string): RunState {
    const run = this.#board.get(runId);
    if (run === undefined) throw new UnknownRun(runId);
    return run;
  }

  // Open long-poll waits across all runs. The observable for a caller that has
  // to release a waiter when its client disconnects.
  get waiterCount(): number {
    let count = 0;
    for (const waiters of this.#waiters.values()) count += waiters.size;
    return count;
  }

  /**
   * The Run state and the effective completion contracts the process working it
   * needs before it reports.
   */
  inspect(runId: string): RunInspection {
    const run = this.get(runId);
    return {
      runId: run.runId,
      runType: run.runType,
      status: run.status,
      input: run.input,
      ...(run.workflowId === undefined ? {} : { workflowId: run.workflowId }),
      correlationId: run.correlationId,
      ...(run.data === undefined ? {} : { data: run.data }),
      completion: {
        success: this.#inspectCompletion(run, "success"),
        failure: this.#inspectCompletion(run, "fail"),
      },
    };
  }

  /**
   * Resolves with the run's outcome immediately if the board already shows it
   * terminal, or once this service completes it, or with `timeout` once
   * `timeoutMs` elapses, so a long-poll caller can re-enter.
   */
  async waitForOutcome(runId: string, options: WaitOptions = {}): Promise<WaitResult> {
    const { signal, timeoutMs } = options;
    this.#pruneCompleting();
    const run = this.#board.get(runId);
    if (run === undefined) throw new UnknownRun(runId);

    const outcome = this.#outcomeOf(run);
    if (outcome !== undefined) return outcome;
    if (signal?.aborted) throw signal.reason;

    return new Promise<WaitResult>((resolve, reject) => {
      const waiters = this.#waitersFor(runId);
      let timer: ReturnType<typeof setTimeout> | undefined;

      const cleanup = () => {
        waiters.delete(waiter);
        if (waiters.size === 0) this.#waiters.delete(runId);
        if (timer !== undefined) clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
      };
      const onAbort = () => {
        cleanup();
        reject(signal!.reason);
      };
      const waiter: Waiter = (result) => {
        cleanup();
        resolve(result);
      };

      waiters.add(waiter);
      signal?.addEventListener("abort", onAbort, { once: true });
      if (timeoutMs !== undefined) {
        timer = setTimeout(() => waiter({ status: "timeout" }), timeoutMs);
      }
    });
  }

  async succeed(runId: string, data: Record<string, unknown>): Promise<CompletionResult> {
    return this.#complete(runId, data, "success");
  }

  async fail(runId: string, data: Record<string, unknown>): Promise<CompletionResult> {
    return this.#complete(runId, data, "fail");
  }

  async #complete(
    runId: string,
    data: Record<string, unknown>,
    kind: "success" | "fail",
  ): Promise<CompletionResult> {
    this.#pruneCompleting();
    const run = this.#board.get(runId);
    if (run === undefined) throw new UnknownRun(runId);
    const inFlight = this.#completing.get(runId);
    if (inFlight !== undefined) throw new RunAlreadyTerminal(runId, inFlight.status);
    if (isTerminal(run.status)) throw new RunAlreadyTerminal(runId, run.status);

    const { outcomeDef, runSchema } = this.#completionContract(run, kind);
    const parsed = (runSchema ?? outcomeDef.schema).safeParse(
      runSchema === undefined ? { ...run.input, ...data } : data,
    );
    if (!parsed.success) {
      await this.#log.append(RunCompletionRejected.create({ runId, issues: parsed.error.issues }), {
        origin: SERVICE_ORIGIN,
        runId,
        correlationId: run.correlationId,
        workflowId: run.workflowId,
      });
      throw new CompletionValidationError(runId, parsed.error.issues);
    }

    const status = kind === "success" ? "succeeded" : "failed";
    // Parsed where a run schema shaped it, so a coercion or default reaches the
    // log and whoever awaits the run, not just the outcome event.
    const outcome = (runSchema === undefined ? data : parsed.data) as Record<string, unknown>;
    // Mark terminal before the await so a concurrent completion (succeed racing
    // succeed or fail) throws rather than appending a second outcome.
    this.#completing.set(runId, { status, data: outcome });
    const lifecycle =
      kind === "success"
        ? RunSucceeded.create({ runId, data: outcome })
        : RunFailed.create({ runId, data: outcome });
    try {
      await this.#log.append([lifecycle, outcomeDef.create(parsed.data)], {
        origin: SERVICE_ORIGIN,
        runId,
        correlationId: run.correlationId,
        workflowId: run.workflowId,
      });
    } catch (err) {
      // The append never landed, so the run is still open. Withdraw the mark
      // rather than leaving it wedged behind a completion that doesn't exist.
      this.#completing.delete(runId);
      throw err;
    }

    this.#wakeWaiters(runId, { status, data: outcome });
    return { workflowId: run.workflowId };
  }

  // The outcome of a completed run, or undefined while it is still open. The
  // in-process entry covers the window before the fold reflects the completion.
  #outcomeOf(run: RunState): RunOutcome | undefined {
    const completing = this.#completing.get(run.runId);
    if (completing !== undefined) return completing;
    if (!isTerminal(run.status)) return undefined;
    return { status: run.status, data: run.data ?? {} };
  }

  #outcomeEvent(run: RunState, outcome: "onSuccess" | "onFail") {
    const def = stelisRuns[run.runType];
    if (def === undefined) throw new UnregisteredRunType(run.runType);
    return def[outcome];
  }

  #completionContract(run: RunState, kind: "success" | "fail") {
    return {
      outcomeDef: this.#outcomeEvent(run, kind === "success" ? "onSuccess" : "onFail"),
      runSchema: kind === "success" ? this.#successSchemaOf?.(run.runId) : undefined,
    };
  }

  #inspectCompletion(run: RunState, kind: "success" | "fail"): CompletionContract {
    const { outcomeDef, runSchema } = this.#completionContract(run, kind);
    const inspected = inspectInputSchema(runSchema ?? outcomeDef.schema);
    return {
      outcome: kind === "success" ? "success" : "failure",
      event: outcomeDef.name,
      validationMode: runSchema === undefined ? "merged_input" : "data_only",
      ...(runSchema === undefined ? { existingInput: run.input } : {}),
      ...inspected,
    };
  }

  // Drops the in-process completion bridge once the board's fold has caught up.
  #pruneCompleting(): void {
    for (const id of this.#completing.keys()) {
      const status = this.#board.get(id)?.status;
      if (status !== undefined && isTerminal(status)) this.#completing.delete(id);
    }
  }

  #waitersFor(runId: string): Set<Waiter> {
    let waiters = this.#waiters.get(runId);
    if (waiters === undefined) {
      waiters = new Set();
      this.#waiters.set(runId, waiters);
    }
    return waiters;
  }

  #wakeWaiters(runId: string, result: WaitResult): void {
    const waiters = this.#waiters.get(runId);
    if (waiters === undefined) return;
    for (const waiter of [...waiters]) waiter(result);
  }
}
