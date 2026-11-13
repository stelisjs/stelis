import { uuidv7 } from "uuidv7";
import { isTerminal, type RunState } from "./run-fold.js";
import type { RunOutcome, WaitOptions, WaitResult } from "./run-service.js";
import type { z } from "zod";
import {
  StepCancelled,
  type Lineage,
  type StepExecution,
  type StepExecutor,
  type StepRun,
  type StepRunOptions,
} from "./reaction.js";
import { STEP_RUN_TYPE } from "../system/stelis-runs.js";
import type { ProcessHost } from "./ports.js";
import { RunTerminal, type ReopenRefusal, type SessionHealth } from "./terminals.js";
import { reason } from "../../shared/reason.js";
import { note } from "./run-log-recorder.js";
import { OutputTail } from "./output-tail.js";

export interface StepTags extends Record<string, unknown> {
  commandId: string;
  handler: string;
  command: string;
  cwd?: string;
  reopen?: string;
}

export interface StepLog {
  started(step: { runId: string; tags: StepTags }, lineage: Lineage): Promise<void>;
  exited(step: { runId: string; exitCode: number }, lineage: Lineage): Promise<void>;
  succeeded(runId: string, data: Record<string, unknown>): Promise<void>;
  failed(runId: string, data: Record<string, unknown>): Promise<void>;
}

export interface StepBoard {
  get(runId: string): RunState | undefined;
  all(): RunState[];
}

export interface StepHostOptions {
  processes: ProcessHost;
  runBoard: StepBoard;
  stepLog: StepLog;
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

interface Run {
  health: SessionHealth;
  terminal: RunTerminal;
  lineage?: Lineage;
  cwd?: string;
  reopen?: string;
  keepAlive?: boolean;
  exited?: Promise<number>;
  finishedAt?: number;
  cancelled?: string;
}

/**
 * Starts and supervises one process per handler step. `run` rejects at its
 * caller when the step cannot be recorded at all or when it was cancelled;
 * everything else resolves to an outcome.
 */
export class StepHost implements StepExecutor {
  readonly #options: StepHostOptions;
  readonly #warn: (message: string) => void;
  readonly #runs = new Map<string, Run>();
  readonly #inFlight = new Set<Promise<unknown>>();
  readonly #listeners = new Set<() => void>();
  readonly #shutdown = new AbortController();
  #stelisUrl = "";
  #started = false;
  #stopping = false;

  constructor(options: StepHostOptions) {
    this.#options = options;
    this.#warn = options.warn ?? (() => {});
  }

  async start(stelisUrl: string): Promise<void> {
    if (this.#started) {
      throw new Error("StepHost is already started.");
    }
    this.#started = true;
    this.#stelisUrl = stelisUrl;
    await this.sweep();
  }

  async stop(): Promise<void> {
    this.#stopping = true;
    this.#shutdown.abort();
    for (const run of this.#runs.values()) {
      if (run.health.status === "running") {
        run.cancelled ??= "stelis stopped before the step finished.";
      }
      run.terminal.kill("SIGTERM");
    }
    const hardKill = setTimeout(() => {
      for (const run of this.#runs.values()) {
        run.terminal.kill("SIGKILL");
      }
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
        this.#warn(`StepHost listener threw: ${reason(err)}`);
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

  async kill(runId: string): Promise<void> {
    const run = this.#runs.get(runId);
    if (run?.health.status !== "running" || run.exited === undefined) {
      return;
    }
    run.terminal.kill("SIGTERM");
    const hardKill = setTimeout(
      () => run.terminal.kill("SIGKILL"),
      this.#options.killTimeoutMs ?? DEFAULT_KILL_TIMEOUT_MS,
    );
    try {
      await run.exited;
    } finally {
      clearTimeout(hardKill);
    }
  }

  async run(step: StepRun, options: StepRunOptions = {}): Promise<StepExecution> {
    if (!this.#started || this.#stopping) {
      throw new Error("StepHost is not running.");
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
    if (!run) {
      throw new Error(`No step "${runId}".`);
    }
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
    if (state === undefined) {
      return "unknown-run";
    }
    let run = this.#runs.get(runId);
    const recordedReopen = state.tags["reopen"];
    const reopen = run?.reopen ?? (typeof recordedReopen === "string" ? recordedReopen : undefined);
    if (reopen === undefined) {
      return "not-declared";
    }
    if (!isTerminal(state.status)) {
      return "not-finished";
    }
    if (run?.health.status === "running") {
      return "already-open";
    }
    if (!this.#started || this.#stopping) {
      return "unavailable";
    }

    if (run === undefined) {
      const terminal = new RunTerminal(runId, this.#warn);
      const { recordOutput } = this.#options;
      if (recordOutput !== undefined) {
        terminal.subscribe((chunk) => recordOutput(runId, chunk));
      }
      const recordedCwd = state.tags["cwd"];
      run = {
        terminal,
        cwd: typeof recordedCwd === "string" ? recordedCwd : undefined,
        reopen,
        health: { runId, runType: STEP_RUN_TYPE, status: "exited" },
        finishedAt: Date.now(),
      };
      this.#runs.set(runId, run);
    }

    this.#options.recordOutput?.(
      runId,
      note(`${String(state.tags["handler"])} step reopened: ${reopen}`),
    );
    run.health = { runId, runType: STEP_RUN_TYPE, status: "running" };
    run.finishedAt = undefined;
    this.#notify();

    let exited: Promise<number>;
    try {
      exited = run.terminal.spawn(this.#options.processes, {
        label: runId,
        command: reopen,
        cwd: run.cwd,
        vars: { STELIS_URL: this.#stelisUrl, ...BLANK_INHERITED_RUN_ENV },
      });
      run.exited = exited;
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
   * Public because it starts nothing, so it runs even for a project whose
   * handlers are gone from the config and whose steps nothing else would close.
   */
  async sweep(): Promise<void> {
    for (const run of this.#options.runBoard.all()) {
      if (run.runType !== STEP_RUN_TYPE || isTerminal(run.status)) {
        continue;
      }
      try {
        await this.#options.stepLog.failed(run.runId, {
          reason: "The step did not survive the last `stelis start`.",
        });
      } catch (err) {
        this.#warn(`Step "${run.runId}" could not be failed at boot: ${reason(err)}`);
      }
    }
  }

  async #execute(step: StepRun, runId: string, options: StepRunOptions): Promise<StepExecution> {
    const command = await this.#resolve(step.command, runId, options.signal);
    const reopen =
      step.reopen === undefined
        ? undefined
        : await this.#resolve(step.reopen, runId, options.signal);
    const tags =
      step.tags === undefined ? {} : await this.#resolve(step.tags, runId, options.signal);
    this.#throwIfPreparationCancelled(runId, options.signal);

    await this.#options.stepLog.started(
      {
        runId,
        tags: {
          ...tags,
          commandId: step.commandId,
          handler: step.handler,
          command,
          ...(step.cwd === undefined ? {} : { cwd: step.cwd }),
          ...(reopen === undefined ? {} : { reopen }),
        },
      },
      step.lineage,
    );
    options.onStarted?.(runId);

    const terminal = new RunTerminal(runId, this.#warn);
    const state: Run = {
      terminal,
      lineage: step.lineage,
      cwd: step.cwd,
      reopen,
      keepAlive: step.keepAlive,
      health: { runId, runType: STEP_RUN_TYPE, status: "running" },
    };
    this.#runs.set(runId, state);
    this.#notify();

    const { recordOutput } = this.#options;
    if (recordOutput !== undefined) {
      recordOutput(runId, note(`${step.handler} (${step.commandId}) step: ${command}`));
      terminal.subscribe((chunk) => recordOutput(runId, chunk));
    }

    const plain = step.result === undefined && step.endOn === undefined;
    const tail = new OutputTail();
    const unsubscribe = plain ? terminal.subscribe((chunk) => tail.write(chunk)) : () => {};
    const onAbort = () => {
      state.cancelled ??= "The handler stopped before the step finished.";
      terminal.kill("SIGTERM");
    };
    options.signal?.addEventListener("abort", onAbort, { once: true });
    try {
      let exited: Promise<number>;
      try {
        exited = terminal.spawn(this.#options.processes, {
          label: runId,
          command,
          cwd: state.cwd,
          vars: {
            STELIS_URL: this.#stelisUrl,
            STELIS_RUN_ID: runId,
            STELIS_CORRELATION_ID: step.lineage.correlationId,
          },
        });
        state.exited = exited;
      } catch (err) {
        recordOutput?.(runId, note(`step could not start: ${reason(err)}`));
        this.#finish(state, 1);
        const output = `The step could not start: ${reason(err)}`;
        const outcome = await this.#report(runId, "failed", { exitCode: 1, reason: output });
        return { runId, outcome, output };
      }

      if (plain) {
        return await this.#ran(state, exited, tail);
      }
      return { runId, outcome: await this.#settle(runId, state, exited) };
    } finally {
      unsubscribe();
      options.signal?.removeEventListener("abort", onAbort);
    }
  }

  async #resolve<T>(
    given: T | ((step: { runId: string }) => T | Promise<T>),
    runId: string,
    signal: AbortSignal | undefined,
  ): Promise<T> {
    this.#throwIfPreparationCancelled(runId, signal);
    const result =
      typeof given === "function"
        ? (given as (step: { runId: string }) => T | Promise<T>)({ runId })
        : given;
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
    if (this.#stopping || signal?.aborted) {
      throw preparationCancelled(runId);
    }
  }

  async #settle(runId: string, state: Run, exited: Promise<number>): Promise<RunOutcome> {
    const waiting = new AbortController();
    const reported = this.#options
      .waitForOutcome(runId, { signal: waiting.signal })
      .catch(() => ({ status: "timeout" }) as WaitResult);
    try {
      const reportedBeforeExit = await Promise.race([reported, exited.then(() => undefined)]);
      if (reportedBeforeExit !== undefined && reportedBeforeExit.status !== "timeout") {
        const kept = state.keepAlive === true && reportedBeforeExit.status === "succeeded";
        this.#endCompleted(state, exited, kept);
        return reportedBeforeExit;
      }
      const exitCode = await exited;
      await this.#exit(state, exitCode);
      if (state.cancelled !== undefined) {
        return await this.#cancel(state, exitCode);
      }

      const settled = await this.#options.waitForOutcome(runId, {
        timeoutMs: this.#options.reportGraceMs ?? DEFAULT_REPORT_GRACE_MS,
      });
      if (settled.status !== "timeout") {
        return settled;
      }
      return await this.#report(runId, "failed", {
        exitCode,
        reason: `The step exited with code ${exitCode} without reporting an outcome.`,
      });
    } finally {
      waiting.abort();
    }
  }

  async #ran(state: Run, exited: Promise<number>, tail: OutputTail): Promise<StepExecution> {
    const { runId } = state.health;
    const exitCode = await exited;
    await this.#exit(state, exitCode);
    if (state.cancelled !== undefined) {
      return await this.#cancel(state, exitCode);
    }
    const outcome = await this.#report(runId, exitCode === 0 ? "succeeded" : "failed", {
      exitCode,
    });
    return { runId, outcome, output: tail.text() };
  }

  async #cancel(state: Run, exitCode: number): Promise<never> {
    const { runId } = state.health;
    const cancelled = state.cancelled!;
    await this.#report(runId, "failed", { exitCode, reason: cancelled });
    throw new StepCancelled(runId, { reason: cancelled });
  }

  async #report(
    runId: string,
    status: RunOutcome["status"],
    data: Record<string, unknown>,
  ): Promise<RunOutcome> {
    try {
      if (status === "succeeded") {
        await this.#options.stepLog.succeeded(runId, data);
      } else {
        await this.#options.stepLog.failed(runId, data);
      }
      return { status, data };
    } catch (err) {
      const settled = await this.#options
        .waitForOutcome(runId, { timeoutMs: 0 })
        .catch(() => ({ status: "timeout" }) as WaitResult);
      if (settled.status !== "timeout") {
        return settled;
      }
      throw err;
    }
  }

  #endCompleted(state: Run, exited: Promise<number>, kept: boolean): void {
    const grace = this.#options.completionGraceMs ?? DEFAULT_COMPLETION_GRACE_MS;
    const timer = kept ? undefined : setTimeout(() => state.terminal.kill("SIGTERM"), grace);
    const settle = exited
      .then((exitCode) => {
        clearTimeout(timer);
        return this.#exit(state, exitCode);
      })
      .finally(() => this.#inFlight.delete(settle));
    this.#inFlight.add(settle);
  }

  async #exit(state: Run, exitCode: number): Promise<void> {
    if (state.health.status === "exited") {
      return;
    }
    this.#finish(state, exitCode);
    const { runId } = state.health;
    if (state.lineage === undefined) {
      return;
    }
    try {
      await this.#options.stepLog.exited({ runId, exitCode }, state.lineage);
    } catch (err) {
      this.#warn(`Step "${runId}" exit could not be recorded: ${reason(err)}`);
    }
  }

  #finish(state: Run, exitCode: number): void {
    if (state.health.status === "exited") {
      return;
    }
    state.health.status = "exited";
    state.health.exitCode = exitCode;
    state.finishedAt = Date.now();
    this.#options.recordOutput?.(state.health.runId, note(`step exited with code ${exitCode}`));
    this.#notify();
  }

  #prune(): void {
    const finished = [...this.#runs.values()]
      .filter((run) => run.finishedAt !== undefined)
      .sort((a, b) => a.finishedAt! - b.finishedAt!);
    let excess = finished.length - (this.#options.maxFinishedRuns ?? DEFAULT_MAX_FINISHED);

    if (excess <= 0) {
      return;
    }
    for (const run of finished) {
      if (excess <= 0) {
        break;
      }
      this.#runs.delete(run.health.runId);
      excess -= 1;
    }
    this.#notify();
  }
}

function preparationCancelled(runId: string): StepCancelled {
  return new StepCancelled(runId, { reason: "The step was cancelled before it started." });
}
