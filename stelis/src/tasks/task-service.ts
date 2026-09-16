// The operations behind the task endpoints: listing, atomic claim, waiting on an
// outcome, and the completion sequence. Reads task state from
// the board, records every transition on the log.

import type { z } from "zod";
import {
  CompletionValidationError,
  NoPendingTask,
  PromptRenderError,
  TaskAlreadyTerminal,
  UnknownTask,
  UnregisteredTaskType,
} from "./errors.js";
import type { EventLog } from "../event-store/event-log.js";
import { TaskClaimed, TaskCompletionRejected, TaskFailed, TaskSucceeded } from "../stelisEvents.js";
import { isTerminal } from "./task-board.js";
import type { TaskBoard, TaskState } from "./task-board.js";
import { isReservedTaskType, type TaskDef, type TaskSnapshot } from "./task.js";
import { inspectInputSchema, type SchemaInspection } from "./schema-inspection.js";

// Resolves a task type back to its definition so the service can reach the
// input and outcome (`onSuccess`/`onFail`) schemas. The reverse of the runtime's
// def→type `TaskTypeRegistry`.
export interface TaskDefRegistry {
  taskDefOf(taskType: string): TaskDef | undefined;
}

export interface TaskServiceOptions {
  log: EventLog;
  taskBoard: TaskBoard;
  taskRegistry: TaskDefRegistry;
  // Consulted before the task type's own `onSuccess` schema; a task resolving
  // nothing here validates against that type schema as ever.
  successSchemaOf?(taskId: string): z.ZodObject | undefined;
}

// The filters `stelis tasks` and claim selection share.
export interface TaskQuery {
  type?: string;
  // Fields the task must declare with a matching value.
  strictFilters?: Record<string, unknown>;
  // Fields a task may omit but must not contradict.
  lenientFilters?: Record<string, unknown>;
}

export interface ClaimRequest extends TaskQuery {
  // Claim this specific task if it is pending; otherwise select the oldest
  // pending task matching `type` and the filters.
  taskId?: string;
  // Recorded as the claim event's origin, so the log says who took the work.
  origin?: string;
}

// The snapshot handed to a worker on a successful claim. Worker instructions
// travel as ordinary input fields, so `input` carries a task's `prompt` and
// `context`.
export interface ClaimedTask extends TaskSnapshot {
  // What to tell the worker, from the task's own `prompt`. Absent for a task type
  // that defines none: its type and input are the whole brief.
  prompt?: string;
}

export interface WaitOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

// A completed task's terminal state plus the data its completion carried.
export interface TaskOutcome {
  status: "succeeded" | "failed";
  data: Record<string, unknown>;
}

// The result of a `waitForOutcome`: the task's outcome, or the wait elapsing so a
// long-poll caller can re-enter.
export type WaitResult = TaskOutcome | { status: "timeout" };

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

export interface TaskInspection {
  taskId: string;
  taskType: string;
  status: TaskState["status"];
  input: Record<string, unknown>;
  prompt?: string;
  workflowId?: string;
  correlationId: string;
  claimedBy?: string;
  data?: Record<string, unknown>;
  completion: {
    success: CompletionContract;
    failure: CompletionContract;
  };
}

type Waiter = (result: WaitResult) => void;

const SERVICE_ORIGIN = "server";

/**
 * Server-side task operations: atomic claim selection and the completion
 * sequence. Reads state from the live {@link TaskBoard} and records transitions on the
 * {@link EventLog}.
 */
export class TaskService {
  readonly #log: EventLog;
  readonly #board: TaskBoard;
  readonly #registry: TaskDefRegistry;

  // Serializes claims into one critical section at a time, so selection and the
  // `TaskClaimed` append can't interleave across concurrent callers.
  #claimQueue: Promise<void> = Promise.resolve();
  // Tasks this service has claimed but whose claim the board's async fold may
  // not reflect yet. Guards against a second claim re-selecting them.
  readonly #claimed = new Set<string>();
  // Tasks whose terminal event has been appended but whose terminal state the
  // fold may not reflect yet. Guards against concurrent double completion, and
  // carries the outcome so a wait entered in that window still resolves.
  readonly #completing = new Map<string, TaskOutcome>();
  readonly #waiters = new Map<string, Set<Waiter>>();
  readonly #successSchemaOf: TaskServiceOptions["successSchemaOf"];

  constructor(options: TaskServiceOptions) {
    this.#log = options.log;
    this.#board = options.taskBoard;
    this.#registry = options.taskRegistry;
    this.#successSchemaOf = options.successSchemaOf;
  }

  async claim(request: ClaimRequest = {}): Promise<ClaimedTask> {
    return this.#serializeClaim(() => this.#claimNow(request));
  }

  /**
   * Every task matching the filters, in FIFO order, whatever its status.
   */
  list(query: TaskQuery = {}): TaskState[] {
    return this.#matching(query);
  }

  /**
   * The full folded state of one task, whatever its status. Throws
   * {@link UnknownTask} for a task the log has never seen.
   */
  get(taskId: string): TaskState {
    const task = this.#board.get(taskId);
    if (task === undefined) throw new UnknownTask(taskId);
    return task;
  }

  // Open long-poll waits across all tasks. The observable for a caller that has
  // to release a waiter when its client disconnects.
  get waiterCount(): number {
    let count = 0;
    for (const waiters of this.#waiters.values()) count += waiters.size;
    return count;
  }

  async #claimNow(request: ClaimRequest): Promise<ClaimedTask> {
    this.#pruneClaimed();
    this.#pruneCompleting();

    let task: TaskState;
    if (request.taskId !== undefined) {
      const found = this.#board.get(request.taskId);
      if (
        found === undefined ||
        found.status !== "pending" ||
        this.#claimed.has(request.taskId) ||
        this.#completing.has(request.taskId)
      ) {
        throw new NoPendingTask(request.taskId);
      }
      task = found;
    } else {
      const selected = this.#selectPending(request);
      if (selected === undefined) {
        throw new NoPendingTask();
      }
      task = selected;
    }

    // Before the claim is recorded: a `prompt` that throws must not leave a task
    // claimed with nobody able to be told what the work is. A task type with no
    // prompt at all is not that case: there is nothing to render, and its type
    // and input travel with the claim regardless.
    const prompt = this.#promptFor(task);

    await this.#log.append(TaskClaimed.create({ taskId: task.taskId }), {
      origin: request.origin ?? SERVICE_ORIGIN,
      taskId: task.taskId,
      correlationId: task.correlationId,
      workflowId: task.workflowId,
    });
    this.#claimed.add(task.taskId);

    return {
      taskId: task.taskId,
      taskType: task.taskType,
      input: task.input,
      prompt,
    };
  }

  /**
   * The prompt a claim of `taskId` would carry, for a reader that is not claiming
   * it, and undefined for a task type that defines none. Throws {@link UnknownTask}
   * for a task the log has never seen.
   */
  promptOf(taskId: string): string | undefined {
    const task = this.#board.get(taskId);
    if (task === undefined) throw new UnknownTask(taskId);
    return this.#promptFor(task);
  }

  /**
   * The Run state and the effective completion contracts an external worker
   * needs before it reports.
   */
  inspect(taskId: string): TaskInspection {
    const task = this.get(taskId);
    const prompt = this.#promptFor(task);
    return {
      taskId: task.taskId,
      taskType: task.taskType,
      status: task.status,
      input: task.input,
      ...(prompt === undefined ? {} : { prompt }),
      ...(task.workflowId === undefined ? {} : { workflowId: task.workflowId }),
      correlationId: task.correlationId,
      ...(task.claimedBy === undefined ? {} : { claimedBy: task.claimedBy }),
      ...(task.data === undefined ? {} : { data: task.data }),
      completion: {
        success: this.#inspectCompletion(task, "success"),
        failure: this.#inspectCompletion(task, "fail"),
      },
    };
  }

  // A type with no definition has no prompt to run, the same way it has no
  // outcome schema to validate against, while a definition with no `prompt` has
  // nothing to say beyond its type and input, which is a task, not an error.
  #promptFor(task: TaskSnapshot): string | undefined {
    const def = this.#registry.taskDefOf(task.taskType);
    if (def === undefined) throw new UnregisteredTaskType(task.taskType);
    if (def.prompt === undefined) return undefined;
    try {
      return def.prompt({
        taskId: task.taskId,
        taskType: task.taskType,
        input: task.input,
      });
    } catch (cause) {
      throw new PromptRenderError(task.taskType, cause);
    }
  }

  // Tasks passing both filters, in FIFO order. Strict and lenient fields are
  // applied as separate queries and intersected.
  #matching(query: TaskQuery): TaskState[] {
    const strict = this.#board.query({
      taskType: query.type,
      fields: query.strictFilters,
      mode: "strict",
    });
    if (query.lenientFilters === undefined) return strict;
    const lenient = new Set(
      this.#board.query({ fields: query.lenientFilters, mode: "lenient" }).map((t) => t.taskId),
    );
    return strict.filter((t) => lenient.has(t.taskId));
  }

  // Oldest claimable match. A reserved task type is only reached by a request
  // that names it. Workflow steps and bot sessions are claimed by their hosts.
  #selectPending(request: ClaimRequest): TaskState | undefined {
    return this.#matching(request).find(
      (t) =>
        t.status === "pending" &&
        !this.#claimed.has(t.taskId) &&
        !this.#completing.has(t.taskId) &&
        (request.type !== undefined || !isReservedTaskType(t.taskType)),
    );
  }

  /**
   * Resolves with the task's outcome immediately if the board already shows it
   * terminal, or once this service completes it, or with `timeout` once
   * `timeoutMs` elapses, so a long-poll caller can re-enter.
   */
  async waitForOutcome(taskId: string, options: WaitOptions = {}): Promise<WaitResult> {
    const { signal, timeoutMs } = options;
    this.#pruneCompleting();
    const task = this.#board.get(taskId);
    if (task === undefined) throw new UnknownTask(taskId);

    const outcome = this.#outcomeOf(task);
    if (outcome !== undefined) return outcome;
    if (signal?.aborted) throw signal.reason;

    return new Promise<WaitResult>((resolve, reject) => {
      const waiters = this.#waitersFor(taskId);
      let timer: ReturnType<typeof setTimeout> | undefined;

      const cleanup = () => {
        waiters.delete(waiter);
        if (waiters.size === 0) this.#waiters.delete(taskId);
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

  /**
   * Resolves with the oldest claimable match as soon as there is one, at once if
   * the board already holds it, or with `undefined` when `timeoutMs` elapses, so
   * a long-poll caller can re-enter. What lets a worker loop wait for work instead
   * of asking for it: the answer arrives with the dispatch, not on the next poll.
   */
  async waitForPending(
    query: TaskQuery = {},
    options: WaitOptions = {},
  ): Promise<TaskState | undefined> {
    const { signal, timeoutMs } = options;
    const ready = this.#claimablePending(query);
    if (ready !== undefined) return ready;
    if (signal?.aborted) throw signal.reason;

    return new Promise<TaskState | undefined>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;

      const settle = (task: TaskState | undefined) => {
        cleanup();
        resolve(task);
      };
      const cleanup = () => {
        unsubscribe();
        if (timer !== undefined) clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
      };
      const onAbort = () => {
        cleanup();
        reject(signal!.reason);
      };

      // Re-selects rather than reading the event that woke it: a task becomes
      // claimable through several of them, and selection already knows which.
      const unsubscribe = this.#board.onChange(() => {
        const task = this.#claimablePending(query);
        if (task !== undefined) settle(task);
      });
      signal?.addEventListener("abort", onAbort, { once: true });
      if (timeoutMs !== undefined) timer = setTimeout(() => settle(undefined), timeoutMs);
    });
  }

  // Selection as a claim would make it, with the in-flight sets pruned first:
  // what both `claim` and `waitForPending` mean by "there is work".
  #claimablePending(query: TaskQuery): TaskState | undefined {
    this.#pruneClaimed();
    this.#pruneCompleting();
    return this.#selectPending(query);
  }

  async succeed(taskId: string, data: Record<string, unknown>): Promise<CompletionResult> {
    return this.#complete(taskId, data, "success");
  }

  async fail(taskId: string, data: Record<string, unknown>): Promise<CompletionResult> {
    return this.#complete(taskId, data, "fail");
  }

  async #complete(
    taskId: string,
    data: Record<string, unknown>,
    kind: "success" | "fail",
  ): Promise<CompletionResult> {
    this.#pruneCompleting();
    const task = this.#board.get(taskId);
    if (task === undefined) throw new UnknownTask(taskId);
    const inFlight = this.#completing.get(taskId);
    if (inFlight !== undefined) throw new TaskAlreadyTerminal(taskId, inFlight.status);
    if (isTerminal(task.status)) throw new TaskAlreadyTerminal(taskId, task.status);

    const { outcomeDef, runSchema } = this.#completionContract(task, kind);
    const parsed = (runSchema ?? outcomeDef.schema).safeParse(
      runSchema === undefined ? { ...task.input, ...data } : data,
    );
    if (!parsed.success) {
      await this.#log.append(
        TaskCompletionRejected.create({ taskId, issues: parsed.error.issues }),
        {
          origin: SERVICE_ORIGIN,
          taskId,
          correlationId: task.correlationId,
          workflowId: task.workflowId,
        },
      );
      throw new CompletionValidationError(taskId, parsed.error.issues);
    }

    const status = kind === "success" ? "succeeded" : "failed";
    // Parsed where a run schema shaped it, so a coercion or default reaches the
    // log and whoever awaits the run, not just the outcome event.
    const outcome = (runSchema === undefined ? data : parsed.data) as Record<string, unknown>;
    // Mark terminal before the await so a concurrent completion (succeed racing
    // succeed or fail) throws rather than appending a second outcome.
    this.#completing.set(taskId, { status, data: outcome });
    const lifecycle =
      kind === "success"
        ? TaskSucceeded.create({ taskId, data: outcome })
        : TaskFailed.create({ taskId, data: outcome });
    try {
      await this.#log.append([lifecycle, outcomeDef.create(parsed.data)], {
        origin: SERVICE_ORIGIN,
        taskId,
        correlationId: task.correlationId,
        workflowId: task.workflowId,
      });
    } catch (err) {
      // The append never landed, so the task is still open. Withdraw the mark
      // rather than leaving it wedged behind a completion that doesn't exist.
      this.#completing.delete(taskId);
      throw err;
    }

    this.#wakeWaiters(taskId, { status, data: outcome });
    return { workflowId: task.workflowId };
  }

  // The outcome of a completed task, or undefined while it is still open. The
  // in-process entry covers the window before the fold reflects the completion.
  #outcomeOf(task: TaskState): TaskOutcome | undefined {
    const completing = this.#completing.get(task.taskId);
    if (completing !== undefined) return completing;
    if (!isTerminal(task.status)) return undefined;
    return { status: task.status, data: task.data ?? {} };
  }

  #outcomeEvent(task: TaskState, outcome: "onSuccess" | "onFail") {
    const def = this.#registry.taskDefOf(task.taskType);
    if (def === undefined) throw new UnregisteredTaskType(task.taskType);
    return def[outcome];
  }

  #completionContract(task: TaskState, kind: "success" | "fail") {
    return {
      outcomeDef: this.#outcomeEvent(task, kind === "success" ? "onSuccess" : "onFail"),
      runSchema: kind === "success" ? this.#successSchemaOf?.(task.taskId) : undefined,
    };
  }

  #inspectCompletion(task: TaskState, kind: "success" | "fail"): CompletionContract {
    const { outcomeDef, runSchema } = this.#completionContract(task, kind);
    const inspected = inspectInputSchema(runSchema ?? outcomeDef.schema);
    return {
      outcome: kind === "success" ? "success" : "failure",
      event: outcomeDef.name,
      validationMode: runSchema === undefined ? "merged_input" : "data_only",
      ...(runSchema === undefined ? { existingInput: task.input } : {}),
      ...inspected,
    };
  }

  #pruneClaimed(): void {
    for (const id of this.#claimed) {
      if (this.#board.get(id)?.status !== "pending") this.#claimed.delete(id);
    }
  }

  // Drops the in-process completion bridge once the board's fold has caught up.
  #pruneCompleting(): void {
    for (const id of this.#completing.keys()) {
      if (isTerminal(this.#board.get(id)?.status ?? "pending")) {
        this.#completing.delete(id);
      }
    }
  }

  #serializeClaim<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.#claimQueue.then(fn);
    this.#claimQueue = result.then(
      () => {},
      () => {},
    );
    return result;
  }

  #waitersFor(taskId: string): Set<Waiter> {
    let waiters = this.#waiters.get(taskId);
    if (waiters === undefined) {
      waiters = new Set();
      this.#waiters.set(taskId, waiters);
    }
    return waiters;
  }

  #wakeWaiters(taskId: string, result: WaitResult): void {
    const waiters = this.#waiters.get(taskId);
    if (waiters === undefined) return;
    for (const waiter of [...waiters]) waiter(result);
  }
}
