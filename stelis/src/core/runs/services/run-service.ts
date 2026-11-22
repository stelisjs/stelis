import type { z } from "zod";
import {
  CompletionValidationError,
  RunAlreadyTerminal,
  UnknownRun,
  UnregisteredRunType,
} from "../errors/run-errors.js";
import type { EventLog } from "../../eventsourcing/services/event-log.js";
import {
  RunCompletionRejected,
  RunFailed,
  RunSucceeded,
} from "../../system/events/stelis-events.js";
import { stelisRuns } from "../../system/definitions/stelis-runs.js";
import { isTerminal, type RunState } from "../projections/run-fold.js";
import type { RunBoard } from "./run-board.js";
import {
  inspectInputSchema,
  type SchemaInspection,
} from "./schema-inspection.js";
import {
  reportCompletion,
  type ReportedCompletion,
} from "./completion-report.js";

export interface RunServiceOptions {
  log: EventLog;
  runBoard: RunBoard;
  isCommandRunning?(commandId: string): boolean;
}

export interface WaitOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface RunOutcome {
  status: "succeeded" | "failed";
  data: Record<string, unknown>;
}

export type WaitResult = RunOutcome | { status: "timeout" };

export interface CompletionResult {
  commandId?: string;
}

export interface CompletionContract extends SchemaInspection {
  outcome: "success" | "failure";
}

export interface RunInspection {
  runId: string;
  runType: string;
  status: RunState["status"];
  tags: Record<string, unknown>;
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
  readonly #completedAheadOfFold = new Map<string, RunOutcome>();
  readonly #waiters = new Map<string, Set<Waiter>>();
  readonly #isCommandRunning: (commandId: string) => boolean;

  constructor(options: RunServiceOptions) {
    this.#log = options.log;
    this.#board = options.runBoard;
    this.#isCommandRunning = options.isCommandRunning ?? (() => false);
    this.#log.subscribe((event) => {
      if (RunSucceeded.is(event) || RunFailed.is(event)) {
        const { runId, data } = event.payload;
        this.#wakeWaiters(runId, {
          status: RunSucceeded.is(event) ? "succeeded" : "failed",
          data,
        });
      }
    });
  }

  list(runType?: string): RunState[] {
    const all = this.#board.all();
    return runType === undefined
      ? all
      : all.filter((run) => run.runType === runType);
  }

  /**
   * The full folded state of one run, whatever its status. Throws
   * {@link UnknownRun} for a run the log has never seen.
   */
  get(runId: string): RunState {
    const run = this.#board.get(runId);
    if (run === undefined) {
      throw new UnknownRun(runId);
    }
    return run;
  }

  find(runId: string): RunState | undefined {
    return this.#board.get(runId);
  }

  get waiterCount(): number {
    let count = 0;
    for (const waiters of this.#waiters.values()) {
      count += waiters.size;
    }
    return count;
  }

  /**
   * The Run state and the schemas of the success and failure data the process
   * working it reports.
   */
  inspect(runId: string): RunInspection {
    const run = this.get(runId);
    return {
      runId: run.runId,
      runType: run.runType,
      status: run.status,
      tags: run.tags,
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
  async waitForOutcome(
    runId: string,
    options: WaitOptions = {},
  ): Promise<WaitResult> {
    const { signal, timeoutMs } = options;
    this.#pruneCompletedAheadOfFold();
    const run = this.#board.get(runId);
    if (run === undefined) {
      throw new UnknownRun(runId);
    }

    const outcome = this.#outcomeOf(run);
    if (outcome !== undefined) {
      return outcome;
    }
    if (signal?.aborted) {
      throw signal.reason;
    }

    return new Promise<WaitResult>((resolve, reject) => {
      const waiters = this.#waitersFor(runId);
      let timer: ReturnType<typeof setTimeout> | undefined;

      const cleanup = () => {
        waiters.delete(waiter);
        if (waiters.size === 0) {
          this.#waiters.delete(runId);
        }
        if (timer !== undefined) {
          clearTimeout(timer);
        }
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

  async succeed(
    runId: string,
    data: Record<string, unknown>,
  ): Promise<CompletionResult> {
    return this.#complete(runId, data, "success");
  }

  async fail(
    runId: string,
    data: Record<string, unknown>,
  ): Promise<CompletionResult> {
    return this.#complete(runId, data, "fail");
  }

  /**
   * Records the outcome a process reports for its run, and whether the command
   * whose handler started the run has ended, so nothing will act on it.
   */
  async complete(
    runId: string,
    kind: "success" | "fail",
    data: Record<string, unknown>,
  ): Promise<ReportedCompletion> {
    const completed = await this.#complete(runId, data, kind);
    return reportCompletion(
      runId,
      kind === "success" ? "succeeded" : "failed",
      completed,
      this.#isCommandRunning,
    );
  }

  async #complete(
    runId: string,
    data: Record<string, unknown>,
    kind: "success" | "fail",
  ): Promise<CompletionResult> {
    this.#pruneCompletedAheadOfFold();
    const run = this.#board.get(runId);
    if (run === undefined) {
      throw new UnknownRun(runId);
    }
    const inFlight = this.#completedAheadOfFold.get(runId);
    if (inFlight !== undefined) {
      throw new RunAlreadyTerminal(runId, inFlight.status);
    }
    if (isTerminal(run.status)) {
      throw new RunAlreadyTerminal(runId, run.status);
    }

    const parsed = this.#dataSchema(run, kind).safeParse(data);
    if (!parsed.success) {
      await this.#log.append(
        RunCompletionRejected.create({ runId, issues: parsed.error.issues }),
        {
          origin: SERVICE_ORIGIN,
          runId,
          correlationId: run.correlationId,
        },
      );
      throw new CompletionValidationError(runId, parsed.error.issues);
    }

    const status = kind === "success" ? "succeeded" : "failed";
    this.#completedAheadOfFold.set(runId, { status, data });
    const lifecycle =
      kind === "success"
        ? RunSucceeded.create({ runId, data })
        : RunFailed.create({ runId, data });
    try {
      await this.#log.append(lifecycle, {
        origin: SERVICE_ORIGIN,
        runId,
        correlationId: run.correlationId,
      });
    } catch (err) {
      this.#completedAheadOfFold.delete(runId);
      throw err;
    }

    this.#wakeWaiters(runId, { status, data });
    return typeof run.tags.commandId === "string"
      ? { commandId: run.tags.commandId }
      : {};
  }

  #outcomeOf(run: RunState): RunOutcome | undefined {
    const completing = this.#completedAheadOfFold.get(run.runId);
    if (completing !== undefined) {
      return completing;
    }
    if (!isTerminal(run.status)) {
      return undefined;
    }
    return { status: run.status, data: run.data ?? {} };
  }

  #dataSchema(run: RunState, kind: "success" | "fail"): z.ZodObject {
    const def = stelisRuns[run.runType];
    if (def === undefined) {
      throw new UnregisteredRunType(run.runType);
    }
    return kind === "success" ? def.success : def.failure;
  }

  #inspectCompletion(
    run: RunState,
    kind: "success" | "fail",
  ): CompletionContract {
    return {
      outcome: kind === "success" ? "success" : "failure",
      ...inspectInputSchema(this.#dataSchema(run, kind)),
    };
  }

  #pruneCompletedAheadOfFold(): void {
    for (const id of this.#completedAheadOfFold.keys()) {
      const status = this.#board.get(id)?.status;
      if (status !== undefined && isTerminal(status)) {
        this.#completedAheadOfFold.delete(id);
      }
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
    if (waiters === undefined) {
      return;
    }
    for (const waiter of [...waiters]) {
      waiter(result);
    }
  }
}
