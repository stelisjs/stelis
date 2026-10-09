// Each `execute` call starts a run before spawning its PTY.
// Without a `result` schema the exit code is the outcome; with one, the process
// reports it, and exiting without reporting fails the step after a grace.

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

// The lifecycle facts a step leaves behind. The host does not append them
// itself: what they mean on the log belongs to whoever composed it.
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

// What the host needs of the live board: the boot sweep reads it all, and a
// reopen asks after the one run it is about.
export interface WorkflowStepBoard {
  get(runId: string): RunState | undefined;
  all(): RunState[];
}

export interface WorkflowStepHostOptions {
  // What a relative step `cwd` resolves against.
  projectRoot: string;
  runBoard: WorkflowStepBoard;
  stepLog: WorkflowStepLog;
  // How the host learns a step reported its own outcome.
  waitForOutcome(runId: string, options?: WaitOptions): Promise<WaitResult>;
  // A step's `result` schema while its run is open, for completion validation to
  // find. In memory because the instance is: a report landing after its workflow
  // died finds nothing here and validates against the type's loose schema.
  schemas: Map<string, z.ZodObject>;
  // Everything a step writes, for a store that keeps it past the run's terminal.
  // Called from the PTY's data handler, so it must be sync and must not throw.
  recordOutput?(runId: string, chunk: string): void;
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
  // Also recorded in run input so this run can be rebuilt after pruning.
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

  has(runId: string): boolean {
    return this.#runs.has(runId);
  }

  // Copies, so a reader cannot mutate host state. `reopenable` is per run, since
  // every workflow step shares one run type.
  snapshot(): SessionHealth[] {
    return [...this.#runs.values()].map(({ health, terminal, reopen }) => ({
      ...health,
      ...(reopen === undefined ? {} : { reopenable: true }),
      uptimeMs: terminal.startedAt === undefined ? undefined : Date.now() - terminal.startedAt,
    }));
  }

  // A finished step's scrollback is kept: it is what says how the run went.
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

    let exited: Promise<number>;
    try {
      exited = run.terminal.spawn(this.#pty, {
        command: reopen,
        cwd: run.cwd,
        // A reopened terminal works nothing. Blanked rather than left out: the
        // inherited environment may hold another run's.
        env: spawnEnv({
          STELIS_URL: this.#stelisUrl,
          STELIS_RUN_ID: "",
          STELIS_CORRELATION_ID: "",
        }),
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

    // Before the spawn, so the log opens with the command's echo.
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
    // The callback may have cancelled synchronously. Observe its rejection even
    // if the cancellation check below throws before we reach Promise.race.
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

  // The process may report and stay up (ended after a grace) or exit first (its
  // report gets a grace to land before the exit is the outcome).
  async #settle(runId: string, state: Run, exited: Promise<number>): Promise<RunOutcome> {
    const waiting = new AbortController();
    const reported = this.#options
      .waitForOutcome(runId, { signal: waiting.signal })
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

  // A report the process already made wins: the recorded outcome is the outcome.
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
      state.health.runId,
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
      this.#runs.delete(run.health.runId);
      excess -= 1;
    }
  }
}

// Dim and bracketed so it does not read as something the step printed.
function note(text: string): string {
  return `\x1b[2m[stelis] ${text}\x1b[0m\r\n`;
}

function preparationCancelled(runId: string): Error {
  return new Error(`Workflow step "${runId}" was cancelled before it started.`);
}
