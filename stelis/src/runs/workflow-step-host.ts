// Where a workflow step lives: one PTY per `execute` call, streamed to the
// dashboard the way a cron run is.
//
// Host-driven like a cron run: the step dispatches and claims before it spawns.
// Without a `result` schema the exit code is the outcome; with one, the process
// reports it, and exiting without reporting fails the step after a grace.

import { resolve } from "node:path";
import { uuidv7 } from "uuidv7";
import { isTerminal, type TaskState } from "../tasks/task-fold.js";
import type { DispatchMetadata } from "../tasks/task.js";
import type { TaskOutcome, WaitOptions, WaitResult } from "../tasks/task-service.js";
import type { z } from "zod";
import type { StepCommand, StepExecutor, StepRun, StepRunOptions } from "../tasks/workflow.js";
import { WORKFLOW_STEP_TASK_TYPE } from "../stelisTasks.js";
import { loadNodePty, PtyError, PtyTerminal } from "./pty-terminal.js";
import type { ReopenRefusal, SessionHealth } from "./terminal.js";

// The claim origin a step carries, so a dashboard can link the run to its
// terminal and recorded log.
export const STEP_ORIGIN_PREFIX = "step:";

export function stepOrigin(taskId: string): string {
  return `${STEP_ORIGIN_PREFIX}${taskId}`;
}

// The lifecycle facts a step leaves behind. The host does not append them
// itself: what they mean on the log belongs to whoever composed it.
export interface WorkflowStepLog {
  dispatched(
    step: {
      taskId: string;
      input: { workflow: string; command: string; cwd?: string; reopen?: string };
    },
    lineage: DispatchMetadata,
  ): Promise<void>;
  claimed(taskId: string, lineage: DispatchMetadata): Promise<void>;
  succeeded(taskId: string, data: Record<string, unknown>): Promise<void>;
  failed(taskId: string, data: Record<string, unknown>): Promise<void>;
}

// What the host needs of the live board: the boot sweep reads it all, and a
// reopen asks after the one task it is about.
export interface WorkflowStepBoard {
  get(taskId: string): TaskState | undefined;
  all(): TaskState[];
}

export interface WorkflowStepHostOptions {
  // What a relative step `cwd` resolves against.
  projectRoot: string;
  taskBoard: WorkflowStepBoard;
  stepLog: WorkflowStepLog;
  // How the host learns a step reported its own outcome.
  waitForOutcome(taskId: string, options?: WaitOptions): Promise<WaitResult>;
  // A step's `result` schema while its run is open, for completion validation to
  // find. In memory because the instance is: a report landing after its workflow
  // died finds nothing here and validates against the type's loose schema.
  schemas: Map<string, z.ZodObject>;
  // Everything a step writes, for a store that keeps it past the run's terminal.
  // Called from the PTY's data handler, so it must be sync and must not throw.
  recordOutput?(taskId: string, chunk: string): void;
  warn?(message: string): void;
  // How long a step gets to exit after SIGTERM at shutdown before SIGKILL.
  killTimeoutMs?: number;
  // How long after exit a report may still land before the exit is the outcome.
  reportGraceMs?: number;
  // How long a process that reported gets to exit before SIGTERM: an interactive
  // `claude` returns to its prompt instead of exiting.
  completionGraceMs?: number;
  maxFinishedRuns?: number;
}

const DEFAULT_KILL_TIMEOUT_MS = 3_000;
const DEFAULT_REPORT_GRACE_MS = 2_000;
const DEFAULT_COMPLETION_GRACE_MS = 10_000;
const DEFAULT_MAX_FINISHED = 20;

export class WorkflowStepError extends PtyError {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "WorkflowStepError";
  }
}

interface Run {
  health: SessionHealth;
  terminal: PtyTerminal;
  // Where the step ran, resolved, which is where a reopen runs too.
  cwd: string;
  // Also recorded in task input so this run can be rebuilt after pruning.
  reopen?: string;
  finishedAt?: number;
}

/**
 * Dispatches and supervises one PTY per workflow step. `run` rejects at its
 * caller only when the step cannot be recorded at all; everything after that
 * resolves to an outcome.
 */
export class WorkflowStepHost implements StepExecutor {
  readonly #options: WorkflowStepHostOptions;
  readonly #warn: (message: string) => void;
  readonly #runs = new Map<string, Run>();
  // The executions still in flight. Each drops itself when it finishes, so this
  // is what is left to wait for at shutdown and nothing more.
  readonly #inFlight = new Set<Promise<unknown>>();
  readonly #shutdown = new AbortController();
  #pty: typeof import("node-pty") | undefined;
  #stelisUrl = "";
  #started = false;
  #stopping = false;

  constructor(options: WorkflowStepHostOptions) {
    this.#options = options;
    this.#warn = options.warn ?? (() => {});
  }

  // `stelisUrl` is injected as STELIS_URL, so a step's CLI or MCP client finds
  // this server.
  async start(stelisUrl: string): Promise<void> {
    if (this.#started) {
      throw new Error("WorkflowStepHost is already started.");
    }
    this.#started = true;
    this.#stelisUrl = stelisUrl;

    try {
      this.#pty = await loadNodePty("workflows");
    } catch (err) {
      throw new WorkflowStepError(reason(err), { cause: err });
    }

    await this.sweep();
  }

  // SIGTERM every process group, SIGKILL whatever remains, and wait for the
  // outcomes to be recorded.
  async stop(): Promise<void> {
    this.#stopping = true;
    this.#shutdown.abort();
    for (const run of this.#runs.values()) {
      run.terminal.kill("SIGTERM");
    }
    const hardKill = setTimeout(() => {
      for (const run of this.#runs.values()) run.terminal.kill("SIGKILL");
    }, this.#options.killTimeoutMs ?? DEFAULT_KILL_TIMEOUT_MS);
    while (this.#inFlight.size > 0) {
      await Promise.all([...this.#inFlight].map((p) => p.catch(() => {})));
    }
    clearTimeout(hardKill);
  }

  has(taskId: string): boolean {
    return this.#runs.has(taskId);
  }

  // Copies, so a reader cannot mutate host state. `reopenable` is per run, since
  // every workflow step shares one task type.
  snapshot(): SessionHealth[] {
    return [...this.#runs.values()].map(({ health, terminal, reopen }) => ({
      ...health,
      ...(reopen === undefined ? {} : { reopenable: true }),
      uptimeMs: terminal.startedAt === undefined ? undefined : Date.now() - terminal.startedAt,
    }));
  }

  // A finished step's scrollback is kept: it is what says how the run went.
  scrollback(taskId: string): readonly string[] {
    return this.#existing(taskId).terminal.scrollback();
  }

  subscribe(taskId: string, listener: (chunk: string) => void): () => void {
    return this.#existing(taskId).terminal.subscribe(listener);
  }

  input(taskId: string, data: string): void {
    this.#existing(taskId).terminal.input(data);
  }

  resize(taskId: string, cols: number, rows: number): void {
    this.#existing(taskId).terminal.resize(cols, rows);
  }

  async run(
    step: StepRun,
    options: StepRunOptions = {},
  ): Promise<{ taskId: string; outcome: TaskOutcome }> {
    if (!this.#started || this.#stopping || this.#pty === undefined) {
      throw new Error("WorkflowStepHost is not running.");
    }
    const taskId = uuidv7();
    if (step.result !== undefined) {
      this.#options.schemas.set(taskId, step.result);
    }
    const execution = this.#execute(step, taskId, options).finally(() => {
      this.#options.schemas.delete(taskId);
      this.#inFlight.delete(execution);
      this.#prune();
    });
    this.#inFlight.add(execution);
    return execution;
  }

  #existing(taskId: string): Run {
    const run = this.#runs.get(taskId);
    if (!run) throw new Error(`No workflow step "${taskId}".`);
    return run;
  }

  /**
   * Spawns the step's `reopen` command in the run's kept terminal, so it appears
   * under the step's own scrollback. Returns why nothing was spawned, or
   * undefined once it was. The step's outcome is recorded by then, so the
   * reopened process works nothing and reports nothing: it closes when the human
   * closes it, and a spawn that then fails is an exited run like any other.
   */
  reopen(taskId: string): ReopenRefusal | undefined {
    const task = this.#options.taskBoard.get(taskId);
    if (task === undefined) return "unknown-task";
    let run = this.#runs.get(taskId);
    const recordedReopen = task.input["reopen"];
    const reopen = run?.reopen ?? (typeof recordedReopen === "string" ? recordedReopen : undefined);
    if (reopen === undefined) return "not-declared";
    if (!isTerminal(task.status)) return "not-finished";
    if (run?.health.status === "running") return "already-open";
    if (this.#stopping || this.#pty === undefined) return "unavailable";

    if (run === undefined) {
      const terminal = new PtyTerminal({ label: taskId, warn: this.#warn });
      const { recordOutput } = this.#options;
      if (recordOutput !== undefined) {
        terminal.subscribe((chunk) => recordOutput(taskId, chunk));
      }
      const recordedCwd = task.input["cwd"];
      run = {
        terminal,
        cwd: typeof recordedCwd === "string"
          ? resolve(this.#options.projectRoot, recordedCwd)
          : this.#options.projectRoot,
        reopen,
        health: { taskId, taskType: WORKFLOW_STEP_TASK_TYPE, status: "exited" },
        finishedAt: Date.now(),
      };
      this.#runs.set(taskId, run);
    }

    run.health = { taskId, taskType: WORKFLOW_STEP_TASK_TYPE, status: "running" };
    run.finishedAt = undefined;

    let exited: Promise<number>;
    try {
      exited = run.terminal.spawn(this.#pty, {
        command: reopen,
        cwd: run.cwd,
        // A reopened terminal works nothing. Blanked rather than left out: the
        // inherited environment may hold another run's.
        env: {
          ...process.env,
          STELIS_URL: this.#stelisUrl,
          STELIS_TASK_ID: "",
          STELIS_CORRELATION_ID: "",
        } as Record<string, string>,
      });
    } catch (err) {
      this.#warn(`Reopen for step "${taskId}" could not start: ${reason(err)}`);
      this.#options.recordOutput?.(taskId, note(`reopen could not start: ${reason(err)}`));
      this.#finish(run, 1);
      this.#prune();
      return undefined;
    }

    const settle = exited
      .then((exitCode) => {
        this.#finish(run, exitCode);
        this.#prune();
      })
      .finally(() => this.#inFlight.delete(settle));
    this.#inFlight.add(settle);
    return undefined;
  }

  /**
   * A step still open on the board was left by whatever killed the last process.
   * Failed rather than released: a release would leave it pending, and nothing
   * ever claims a step but the host that dispatched it.
   *
   * Public because it needs no PTY, so it runs even for a project whose
   * workflows are gone from the config and whose steps nothing else would close.
   */
  async sweep(): Promise<void> {
    for (const task of this.#options.taskBoard.all()) {
      if (task.taskType !== WORKFLOW_STEP_TASK_TYPE || isTerminal(task.status)) continue;
      if (task.status === "running" && !task.claimedBy?.startsWith(STEP_ORIGIN_PREFIX)) {
        continue;
      }
      try {
        await this.#options.stepLog.failed(task.taskId, {
          reason: "The step did not survive the last `stelis start`.",
        });
      } catch (err) {
        this.#warn(`Workflow step "${task.taskId}" could not be failed at boot: ${reason(err)}`);
      }
    }
  }

  async #execute(
    step: StepRun,
    taskId: string,
    options: StepRunOptions,
  ): Promise<{ taskId: string; outcome: TaskOutcome }> {
    const command = await this.#resolve(step.command, taskId, options.signal);
    const reopen = step.reopen === undefined
      ? undefined
      : await this.#resolve(step.reopen, taskId, options.signal);
    this.#throwIfPreparationCancelled(taskId, options.signal);

    await this.#options.stepLog.dispatched(
      {
        taskId,
        input: {
          workflow: step.workflow,
          command,
          ...(step.cwd === undefined ? {} : { cwd: step.cwd }),
          ...(reopen === undefined ? {} : { reopen }),
        },
      },
      step.lineage,
    );
    options.onDispatched?.(taskId);

    const terminal = new PtyTerminal({ label: taskId, warn: this.#warn });
    const state: Run = {
      terminal,
      cwd:
        step.cwd === undefined
          ? this.#options.projectRoot
          : resolve(this.#options.projectRoot, step.cwd),
      reopen,
      health: { taskId, taskType: WORKFLOW_STEP_TASK_TYPE, status: "running" },
    };
    this.#runs.set(taskId, state);

    // Before the spawn, so the log opens with the command's echo.
    const { recordOutput } = this.#options;
    if (recordOutput !== undefined) {
      terminal.subscribe((chunk) => recordOutput(taskId, chunk));
    }

    try {
      await this.#options.stepLog.claimed(taskId, step.lineage);
    } catch (err) {
      // The dispatch landed but the claim did not, so spawning would leave a
      // process doing work nothing can record. The next boot's sweep fails it.
      this.#finish(state, 1);
      throw new Error(`Workflow step "${taskId}" could not be claimed: ${reason(err)}`);
    }

    const onAbort = () => terminal.kill("SIGTERM");
    options.signal?.addEventListener("abort", onAbort, { once: true });
    try {
      let exited: Promise<number>;
      try {
        exited = terminal.spawn(this.#pty!, {
          command,
          cwd: state.cwd,
          env: {
            ...process.env,
            STELIS_URL: this.#stelisUrl,
            STELIS_TASK_ID: taskId,
            ...(step.lineage.correlationId === undefined
              ? {}
              : { STELIS_CORRELATION_ID: step.lineage.correlationId }),
            STELIS_CLAIM_ORIGIN: stepOrigin(taskId),
          } as Record<string, string>,
        });
      } catch (err) {
        recordOutput?.(taskId, note(`workflow step could not start: ${reason(err)}`));
        this.#finish(state, 1);
        const outcome = await this.#report(taskId, "failed", {
          exitCode: 1,
          reason: `The step could not start: ${reason(err)}`,
        });
        return { taskId, outcome };
      }

      if (step.result === undefined) {
        const exitCode = await exited;
        this.#finish(state, exitCode);
        const outcome = await this.#report(
          taskId,
          exitCode === 0 ? "succeeded" : "failed",
          { exitCode },
        );
        return { taskId, outcome };
      }
      return { taskId, outcome: await this.#settle(taskId, state, exited) };
    } finally {
      options.signal?.removeEventListener("abort", onAbort);
    }
  }

  async #resolve(
    command: StepCommand,
    taskId: string,
    signal: AbortSignal | undefined,
  ): Promise<string> {
    this.#throwIfPreparationCancelled(taskId, signal);
    const result = typeof command === "function" ? command({ taskId }) : command;
    const work = Promise.resolve(result);
    // The callback may have cancelled synchronously. Observe its rejection even
    // if the cancellation check below throws before we reach Promise.race.
    void work.catch(() => {});
    const onCancelled = () => rejectCancelled?.(preparationCancelled(taskId));
    let rejectCancelled: ((error: Error) => void) | undefined;
    const cancelled = new Promise<never>((_resolve, reject) => {
      rejectCancelled = reject;
      this.#shutdown.signal.addEventListener("abort", onCancelled, { once: true });
      signal?.addEventListener("abort", onCancelled, { once: true });
    });

    try {
      this.#throwIfPreparationCancelled(taskId, signal);
      return await Promise.race([work, cancelled]);
    } finally {
      this.#shutdown.signal.removeEventListener("abort", onCancelled);
      signal?.removeEventListener("abort", onCancelled);
    }
  }

  #throwIfPreparationCancelled(taskId: string, signal: AbortSignal | undefined): void {
    if (this.#stopping || signal?.aborted) throw preparationCancelled(taskId);
  }

  // The process may report and stay up (ended after a grace) or exit first (its
  // report gets a grace to land before the exit is the outcome).
  async #settle(taskId: string, state: Run, exited: Promise<number>): Promise<TaskOutcome> {
    const waiting = new AbortController();
    const reported = this.#options
      .waitForOutcome(taskId, { signal: waiting.signal })
      .catch(() => ({ status: "timeout" }) as WaitResult);
    try {
      // The outcome if the process reported, nothing if it exited first.
      const outcome = await Promise.race([reported, exited.then(() => undefined)]);
      if (outcome !== undefined && outcome.status !== "timeout") {
        this.#endCompleted(state, exited);
        return outcome;
      }
      const exitCode = await exited;
      this.#finish(state, exitCode);

      const settled = await this.#options.waitForOutcome(taskId, {
        timeoutMs: this.#options.reportGraceMs ?? DEFAULT_REPORT_GRACE_MS,
      });
      if (settled.status !== "timeout") return settled;
      return await this.#report(taskId, "failed", {
        exitCode,
        reason: `The step exited with code ${exitCode} without reporting an outcome.`,
      });
    } finally {
      waiting.abort();
    }
  }

  // A report the process already made wins: the recorded outcome is the outcome.
  async #report(
    taskId: string,
    status: TaskOutcome["status"],
    data: Record<string, unknown>,
  ): Promise<TaskOutcome> {
    try {
      if (status === "succeeded") await this.#options.stepLog.succeeded(taskId, data);
      else await this.#options.stepLog.failed(taskId, data);
      return { status, data };
    } catch (err) {
      const settled = await this.#options
        .waitForOutcome(taskId, { timeoutMs: 0 })
        .catch(() => ({ status: "timeout" }) as WaitResult);
      if (settled.status !== "timeout") return settled;
      throw err;
    }
  }

  // An interactive command returns to its prompt rather than exiting once it has
  // reported, and would hold its terminal forever, so it is ended after a grace.
  #endCompleted(state: Run, exited: Promise<number>): void {
    const grace = this.#options.completionGraceMs ?? DEFAULT_COMPLETION_GRACE_MS;
    const timer = setTimeout(() => state.terminal.kill("SIGTERM"), grace);
    const settle = exited
      .then((exitCode) => {
        clearTimeout(timer);
        this.#finish(state, exitCode);
      })
      .finally(() => this.#inFlight.delete(settle));
    this.#inFlight.add(settle);
  }

  #finish(state: Run, exitCode: number): void {
    if (state.health.status === "exited") return;
    state.health.status = "exited";
    state.health.exitCode = exitCode;
    state.finishedAt = Date.now();
    this.#options.recordOutput?.(
      state.health.taskId,
      note(`workflow step exited with code ${exitCode}`),
    );
  }

  // Drops the oldest finished runs over the cap: the outcome is already recorded,
  // so only the terminal goes.
  #prune(): void {
    const finished = [...this.#runs.values()]
      .filter((run) => run.finishedAt !== undefined)
      .sort((a, b) => a.finishedAt! - b.finishedAt!);
    let excess = finished.length - (this.#options.maxFinishedRuns ?? DEFAULT_MAX_FINISHED);

    for (const run of finished) {
      if (excess <= 0) break;
      this.#runs.delete(run.health.taskId);
      excess -= 1;
    }
  }
}

// Dim and bracketed so it does not read as something the step printed.
function note(text: string): string {
  return `\x1b[2m[stelis] ${text}\x1b[0m\r\n`;
}

function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function preparationCancelled(taskId: string): Error {
  return new Error(`Workflow step "${taskId}" was cancelled before dispatch.`);
}
