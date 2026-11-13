import type { z } from "zod";
import {
  CompletionValidationError,
  RunAlreadyTerminal,
  UnknownRun,
  UnregisteredRunType,
} from "./errors.js";
import type { EventLog } from "../events/event-log.js";
import { RunCompletionRejected, RunFailed, RunSucceeded } from "../system/stelis-events.js";
import { stelisRuns } from "../system/stelis-runs.js";
import { isTerminal } from "./run-board.js";
import type { RunBoard, RunState } from "./run-board.js";
import { inspectInputSchema, type SchemaInspection } from "./schema-inspection.js";
import { reportCompletion, type ReportedCompletion } from "./completion-report.js";

export interface RunServiceOptions {
  log: EventLog;
  runBoard: RunBoard;
  successSchemaOf?(runId: string): z.ZodObject | undefined;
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
  event: string;
  validationMode: "merged_tags" | "data_only";
  existingTags?: Record<string, unknown>;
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
  readonly #successSchemaOf: RunServiceOptions["successSchemaOf"];
  readonly #isCommandRunning: (commandId: string) => boolean;

  constructor(options: RunServiceOptions) {
    this.#log = options.log;
    this.#board = options.runBoard;
    this.#successSchemaOf = options.successSchemaOf;
    this.#isCommandRunning = options.isCommandRunning ?? (() => false);
  }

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
    if (run === undefined) {
      throw new UnknownRun(runId);
    }
    return run;
  }

  get waiterCount(): number {
    let count = 0;
    for (const waiters of this.#waiters.values()) {
      count += waiters.size;
    }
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
  async waitForOutcome(runId: string, options: WaitOptions = {}): Promise<WaitResult> {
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

  async succeed(runId: string, data: Record<string, unknown>): Promise<CompletionResult> {
    return this.#complete(runId, data, "success");
  }

  async fail(runId: string, data: Record<string, unknown>): Promise<CompletionResult> {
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

    const { outcomeDef, runSchema } = this.#completionContract(run, kind);
    const parsed = (runSchema ?? outcomeDef.schema).safeParse(
      runSchema === undefined ? { ...run.tags, ...data } : data,
    );
    if (!parsed.success) {
      await this.#log.append(RunCompletionRejected.create({ runId, issues: parsed.error.issues }), {
        origin: SERVICE_ORIGIN,
        runId,
        correlationId: run.correlationId,
      });
      throw new CompletionValidationError(runId, parsed.error.issues);
    }

    const status = kind === "success" ? "succeeded" : "failed";
    const outcome = (runSchema === undefined ? data : parsed.data) as Record<string, unknown>;
    this.#completedAheadOfFold.set(runId, { status, data: outcome });
    const lifecycle =
      kind === "success"
        ? RunSucceeded.create({ runId, data: outcome })
        : RunFailed.create({ runId, data: outcome });
    try {
      await this.#log.append([lifecycle, outcomeDef.create(parsed.data)], {
        origin: SERVICE_ORIGIN,
        runId,
        correlationId: run.correlationId,
      });
    } catch (err) {
      this.#completedAheadOfFold.delete(runId);
      throw err;
    }

    this.#wakeWaiters(runId, { status, data: outcome });
    return typeof run.tags.commandId === "string" ? { commandId: run.tags.commandId } : {};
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

  #outcomeEvent(run: RunState, outcome: "onSuccess" | "onFail") {
    const def = stelisRuns[run.runType];
    if (def === undefined) {
      throw new UnregisteredRunType(run.runType);
    }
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
      validationMode: runSchema === undefined ? "merged_tags" : "data_only",
      ...(runSchema === undefined ? { existingTags: run.tags } : {}),
      ...inspected,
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
