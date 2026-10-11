import { resolve } from "node:path";
import { uuidv7 } from "uuidv7";
import { isTerminal, type RunState } from "../runs/run-fold.js";
import type { RunOutcome, WaitOptions, WaitResult } from "../runs/run-service.js";
import type { z } from "zod";
import type {
  Lineage,
  StepCommand,
  StepExecutor,
  StepRun,
  StepRunOptions,
} from "../runs/workflow.js";
import { WORKFLOW_STEP_RUN_TYPE } from "../stelisRuns.js";
import { loadNodePty, PtyError, PtyTerminal } from "./pty-terminal.js";
import { spawnEnv } from "./spawn-env.js";
import type { ReopenRefusal, SessionHealth } from "./terminal.js";
import { reason } from "../client/http.js";

export interface WorkflowStepLog {
  started(
    step: {
      runId: string;
      input: { workflow: string; command: string; cwd?: string; reopen?: string };
    },
    lineage: Lineage,
  ): Promise<void>;
  succeeded(runId: string, data: Record<string, unknown>): Promise<void>;
  failed(runId: string, data: Record<string, unknown>): Promise<void>;
}

export interface WorkflowStepBoard {
  get(runId: string): RunState | undefined;
  all(): RunState[];
}

export interface WorkflowStepHostOptions {
  projectRoot: string;
  runBoard: WorkflowStepBoard;
  stepLog: WorkflowStepLog;
  waitForOutcome(runId: string, options?: WaitOptions): Promise<WaitResult>;
  schemas: Map<string, z.ZodObject>;
  recordOutput?(runId: string, chunk: string): void;
  warn?(message: string): void;
  killTimeoutMs?: number;
  reportGraceMs?: number;
  completionGraceMs?: number;
  maxFinishedRuns?: number;
}

const DEFAULT_KILL_TIMEOUT_MS = 3_000;
const DEFAULT_REPORT_GRACE_MS = 2_000;
const DEFAULT_COMPLETION_GRACE_MS = 10_000;
const DEFAULT_MAX_FINISHED = 20;

const BLANK_INHERITED_RUN_ENV = {
  STELIS_RUN_ID: "",
  STELIS_CORRELATION_ID: "",
};

export class WorkflowStepError extends PtyError {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "WorkflowStepError";
  }
}

interface Run {
  health: SessionHealth;
  terminal: PtyTerminal;
  cwd: string;
  reopen?: string;
  finishedAt?: number;
}

/**
 * Starts and supervises one PTY per workflow step. `run` rejects at its
 * caller only when the step cannot be recorded at all; everything after that
 * resolves to an outcome.
 */
export class WorkflowStepHost implements StepExecutor {
  readonly #options: WorkflowStepHostOptions;
  readonly #warn: (message: string) => void;
  readonly #runs = new Map<string, Run>();
  readonly #inFlight = new Set<Promise<unknown>>();
  readonly #listeners = new Set<() => void>();
  readonly #shutdown = new AbortController();
  #pty: typeof import("node-pty") | undefined;
  #stelisUrl = "";
  #started = false;
  #stopping = false;

  constructor(options: WorkflowStepHostOptions) {
    this.#options = options;
    this.#warn = options.warn ?? (() => {});
  }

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

  has(runId: string): boolean {
    return this.#runs.has(runId);
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #notify(): void {
    for (const listener of this.#listeners) {
      try {
        listener();
      } catch (err) {
        this.#warn(`WorkflowStepHost listener threw: ${reason(err)}`);
      }
    }
  }

  snapshot(): SessionHealth[] {
    return [...this.#runs.values()].map(({ health, terminal, reopen }) => ({
      ...health,
      ...(reopen === undefined ? {} : { reopenable: true }),
      uptimeMs: terminal.startedAt === undefined ? undefined : Date.now() - terminal.startedAt,
    }));
  }

  scrollback(runId: string): readonly string[] {
    return this.#existing(runId).terminal.scrollback();
  }

  subscribe(runId: string, listener: (chunk: string) => void): () => void {
    return this.#existing(runId).terminal.subscribe(listener);
  }

  input(runId: string, data: string): void {
    this.#existing(runId).terminal.input(data);
  }

  resize(runId: string, cols: number, rows: number): void {
    this.#existing(runId).terminal.resize(cols, rows);
  }

  async run(
    step: StepRun,
    options: StepRunOptions = {},
  ): Promise<{ runId: string; outcome: RunOutcome }> {
    if (!this.#started || this.#stopping || this.#pty === undefined) {
      throw new Error("WorkflowStepHost is not running.");
    }
    const runId = uuidv7();
    if (step.result !== undefined) {
      this.#options.schemas.set(runId, step.result);
    }
    const execution = this.#execute(step, runId, options).finally(() => {
      this.#options.schemas.delete(runId);
      this.#inFlight.delete(execution);
      this.#prune();
    });
    this.#inFlight.add(execution);
    return execution;
  }

  #existing(runId: string): Run {
    const run = this.#runs.get(runId);
    if (!run) throw new Error(`No workflow step "${runId}".`);
    return run;
  }

  /**
   * Spawns the step's `reopen` command in the run's kept terminal, so it appears
   * under the step's own scrollback. Returns why nothing was spawned, or
   * undefined once it was. The step's outcome is recorded by then, so the
   * reopened process works nothing and reports nothing: it closes when the human
   * closes it, and a spawn that then fails is an exited run like any other.
   */
  reopen(runId: string): ReopenRefusal | undefined {
    const state = this.#options.runBoard.get(runId);
    if (state === undefined) return "unknown-run";
    let run = this.#runs.get(runId);
    const recordedReopen = state.input["reopen"];
    const reopen = run?.reopen ?? (typeof recordedReopen === "string" ? recordedReopen : undefined);
    if (reopen === undefined) return "not-declared";
    if (!isTerminal(state.status)) return "not-finished";
    if (run?.health.status === "running") return "already-open";
    if (this.#stopping || this.#pty === undefined) return "unavailable";

    if (run === undefined) {
      const terminal = new PtyTerminal({ label: runId, warn: this.#warn });
      const { recordOutput } = this.#options;
      if (recordOutput !== undefined) {
        terminal.subscribe((chunk) => recordOutput(runId, chunk));
      }
      const recordedCwd = state.input["cwd"];
      run = {
        terminal,
        cwd:
          typeof recordedCwd === "string"
            ? resolve(this.#options.projectRoot, recordedCwd)
            : this.#options.projectRoot,
        reopen,
        health: { runId, runType: WORKFLOW_STEP_RUN_TYPE, status: "exited" },
        finishedAt: Date.now(),
      };
      this.#runs.set(runId, run);
    }

    run.health = { runId, runType: WORKFLOW_STEP_RUN_TYPE, status: "running" };
    run.finishedAt = undefined;
    this.#notify();

    let exited: Promise<number>;
    try {
      exited = run.terminal.spawn(this.#pty, {
        command: reopen,
        cwd: run.cwd,
        env: spawnEnv({ STELIS_URL: this.#stelisUrl, ...BLANK_INHERITED_RUN_ENV }),
      });
    } catch (err) {
      this.#warn(`Reopen for step "${runId}" could not start: ${reason(err)}`);
      this.#options.recordOutput?.(runId, note(`reopen could not start: ${reason(err)}`));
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
   * A step still running on the board was left by whatever killed the last
   * process, and nothing but the host that started it ever finishes it.
   *
   * Public because it needs no PTY, so it runs even for a project whose
   * workflows are gone from the config and whose steps nothing else would close.
   */
  async sweep(): Promise<void> {
    for (const run of this.#options.runBoard.all()) {
      if (run.runType !== WORKFLOW_STEP_RUN_TYPE || isTerminal(run.status)) continue;
      try {
        await this.#options.stepLog.failed(run.runId, {
          reason: "The step did not survive the last `stelis start`.",
        });
      } catch (err) {
        this.#warn(`Workflow step "${run.runId}" could not be failed at boot: ${reason(err)}`);
      }
    }
  }

  async #execute(
    step: StepRun,
    runId: string,
    options: StepRunOptions,
  ): Promise<{ runId: string; outcome: RunOutcome }> {
    const command = await this.#resolve(step.command, runId, options.signal);
    const reopen =
      step.reopen === undefined
        ? undefined
        : await this.#resolve(step.reopen, runId, options.signal);
    this.#throwIfPreparationCancelled(runId, options.signal);

    await this.#options.stepLog.started(
      {
        runId,
        input: {
          workflow: step.workflow,
          command,
          ...(step.cwd === undefined ? {} : { cwd: step.cwd }),
          ...(reopen === undefined ? {} : { reopen }),
        },
      },
      step.lineage,
    );
    options.onStarted?.(runId);

    const terminal = new PtyTerminal({ label: runId, warn: this.#warn });
    const state: Run = {
      terminal,
      cwd:
        step.cwd === undefined
          ? this.#options.projectRoot
          : resolve(this.#options.projectRoot, step.cwd),
      reopen,
      health: { runId, runType: WORKFLOW_STEP_RUN_TYPE, status: "running" },
    };
    this.#runs.set(runId, state);
    this.#notify();

    const { recordOutput } = this.#options;
    if (recordOutput !== undefined) {
      terminal.subscribe((chunk) => recordOutput(runId, chunk));
    }

    const onAbort = () => terminal.kill("SIGTERM");
    options.signal?.addEventListener("abort", onAbort, { once: true });
    try {
      let exited: Promise<number>;
      try {
        exited = terminal.spawn(this.#pty!, {
          command,
          cwd: state.cwd,
          env: spawnEnv({
            STELIS_URL: this.#stelisUrl,
            STELIS_RUN_ID: runId,
            STELIS_CORRELATION_ID: step.lineage.correlationId,
          }),
        });
      } catch (err) {
        recordOutput?.(runId, note(`workflow step could not start: ${reason(err)}`));
        this.#finish(state, 1);
        const outcome = await this.#report(runId, "failed", {
          exitCode: 1,
          reason: `The step could not start: ${reason(err)}`,
        });
        return { runId, outcome };
      }

      if (step.result === undefined) {
        const exitCode = await exited;
        this.#finish(state, exitCode);
        const outcome = await this.#report(runId, exitCode === 0 ? "succeeded" : "failed", {
          exitCode,
        });
        return { runId, outcome };
      }
      return { runId, outcome: await this.#settle(runId, state, exited) };
    } finally {
      options.signal?.removeEventListener("abort", onAbort);
    }
  }

  async #resolve(
    command: StepCommand,
    runId: string,
    signal: AbortSignal | undefined,
  ): Promise<string> {
    this.#throwIfPreparationCancelled(runId, signal);
    const result = typeof command === "function" ? command({ runId }) : command;
    const work = Promise.resolve(result);
    void work.catch(() => {});
    const onCancelled = () => rejectCancelled?.(preparationCancelled(runId));
    let rejectCancelled: ((error: Error) => void) | undefined;
    const cancelled = new Promise<never>((_resolve, reject) => {
      rejectCancelled = reject;
      this.#shutdown.signal.addEventListener("abort", onCancelled, { once: true });
      signal?.addEventListener("abort", onCancelled, { once: true });
    });

    try {
      this.#throwIfPreparationCancelled(runId, signal);
      return await Promise.race([work, cancelled]);
    } finally {
      this.#shutdown.signal.removeEventListener("abort", onCancelled);
      signal?.removeEventListener("abort", onCancelled);
    }
  }

  #throwIfPreparationCancelled(runId: string, signal: AbortSignal | undefined): void {
    if (this.#stopping || signal?.aborted) throw preparationCancelled(runId);
  }

  async #settle(runId: string, state: Run, exited: Promise<number>): Promise<RunOutcome> {
    const waiting = new AbortController();
    const reported = this.#options
      .waitForOutcome(runId, { signal: waiting.signal })
      .catch(() => ({ status: "timeout" }) as WaitResult);
    try {
      const reportedBeforeExit = await Promise.race([reported, exited.then(() => undefined)]);
      if (reportedBeforeExit !== undefined && reportedBeforeExit.status !== "timeout") {
        this.#endCompleted(state, exited);
        return reportedBeforeExit;
      }
      const exitCode = await exited;
      this.#finish(state, exitCode);

      const settled = await this.#options.waitForOutcome(runId, {
        timeoutMs: this.#options.reportGraceMs ?? DEFAULT_REPORT_GRACE_MS,
      });
      if (settled.status !== "timeout") return settled;
      return await this.#report(runId, "failed", {
        exitCode,
        reason: `The step exited with code ${exitCode} without reporting an outcome.`,
      });
    } finally {
      waiting.abort();
    }
  }

  async #report(
    runId: string,
    status: RunOutcome["status"],
    data: Record<string, unknown>,
  ): Promise<RunOutcome> {
    try {
      if (status === "succeeded") await this.#options.stepLog.succeeded(runId, data);
      else await this.#options.stepLog.failed(runId, data);
      return { status, data };
    } catch (err) {
      const settled = await this.#options
        .waitForOutcome(runId, { timeoutMs: 0 })
        .catch(() => ({ status: "timeout" }) as WaitResult);
      if (settled.status !== "timeout") return settled;
      throw err;
    }
  }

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
      state.health.runId,
      note(`workflow step exited with code ${exitCode}`),
    );
    this.#notify();
  }

  #prune(): void {
    const finished = [...this.#runs.values()]
      .filter((run) => run.finishedAt !== undefined)
      .sort((a, b) => a.finishedAt! - b.finishedAt!);
    let excess = finished.length - (this.#options.maxFinishedRuns ?? DEFAULT_MAX_FINISHED);

    if (excess <= 0) return;
    for (const run of finished) {
      if (excess <= 0) break;
      this.#runs.delete(run.health.runId);
      excess -= 1;
    }
    this.#notify();
  }
}

function note(text: string): string {
  return `\x1b[2m[stelis] ${text}\x1b[0m\r\n`;
}

function preparationCancelled(runId: string): Error {
  return new Error(`Workflow step "${runId}" was cancelled before it started.`);
}
