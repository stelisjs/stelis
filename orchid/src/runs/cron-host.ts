// Where a cron script lives: one schedule per `config.crons` entry, and one PTY
// per tick running the entry's script, supervised until it exits and streamed
// to the dashboard the way a task session is. One tick, one run, one terminal.
//
// The whole run lifecycle is host-driven — the tick dispatches, the spawn
// claims, and the script's exit code reports the outcome: 0 succeeds, anything
// else fails. A tick that lands while the previous run is still going is
// skipped, never queued: a schedule names moments, not a backlog.

import { resolve } from "node:path";
import { uuidv7 } from "uuidv7";
import { loadNodePty, PtyError, PtyTerminal } from "./pty-terminal.js";
import type { SessionHealth } from "./session-host.js";
import { isTerminal, type TaskState } from "../tasks/task-fold.js";
import { parseCron, type CronSchedule } from "./cron-schedule.js";

// One entry in `config.crons`, keyed there by the task type its runs appear
// under.
export interface CronDef {
  // Five fields — minute hour day-of-month month day-of-week — matched in
  // local time.
  cron: string;
  // What each tick runs: a path relative to the project root, handed to
  // `node`, so a TypeScript script runs the way the config itself does
  // (Node >= 24, erasable syntax only).
  script: string;
  // Relative to the project root, or absolute. The script path is not resolved
  // against this: `script` stays project-root-relative wherever the run works.
  cwd?: string;
}

// The claim origin a cron run carries — what lets a dashboard link the run to
// the terminal and recorded log of the script that worked it.
export const CRON_ORIGIN_PREFIX = "cron:";

export function cronOrigin(taskId: string): string {
  return `${CRON_ORIGIN_PREFIX}${taskId}`;
}

// The origin of the dispatch itself: the schedule, which no task id names yet.
export const CRON_DISPATCH_ORIGIN = "cron";

// One run of one entry, as the run log sees it.
export interface CronRun {
  taskId: string;
  taskType: string;
}

// The lifecycle facts a run leaves behind. The host does not append them
// itself: what they mean on the log belongs to whoever composed the host.
export interface CronRunLog {
  // Records the dispatch and returns the correlation id the run's remaining
  // events share.
  dispatched(run: CronRun): Promise<string>;
  claimed(run: CronRun, correlationId: string): Promise<void>;
  succeeded(
    run: CronRun,
    correlationId: string,
    data: Record<string, unknown>,
  ): Promise<void>;
  failed(
    run: CronRun,
    correlationId: string,
    data: Record<string, unknown>,
  ): Promise<void>;
}

// What the host needs of the live board: only the boot sweep reads it.
export interface CronTaskBoard {
  all(): TaskState[];
}

// The clock the schedules read and the timers they run on. Injected by tests;
// real time otherwise.
export interface CronTimers {
  now(): number;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(timer: unknown): void;
}

// The read model `GET /api/crons` serves: one entry per schedule.
export interface CronHealth {
  taskType: string;
  cron: string;
  script: string;
  cwd?: string;
  // Epoch ms of the next fire, while armed.
  nextAt?: number;
  // The run in flight, while one is.
  activeTaskId?: string;
}

// Kept as its own name because `config.crons` is what a project sees fail;
// `PtyError` is the shared cause.
export class CronError extends PtyError {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "CronError";
  }
}

export interface CronHostOptions {
  entries: Readonly<Record<string, CronDef>>;
  // What a relative `cwd` and the `script` path resolve against.
  projectRoot: string;
  taskBoard: CronTaskBoard;
  runLog: CronRunLog;
  // Everything a script writes, as it writes it, for a store that keeps it past
  // the run's terminal. Called from the PTY's data handler, so it must be
  // synchronous and must not throw. Absent, output lives only in the scrollback.
  recordOutput?(taskId: string, chunk: string): void;
  warn?(message: string): void;
  killTimeoutMs?: number;
  maxFinishedRuns?: number;
  timers?: CronTimers;
}

// How long a script gets to exit after SIGTERM before SIGKILL takes it down.
const DEFAULT_KILL_TIMEOUT_MS = 3_000;

// How many finished runs keep their terminal. The outcome is already on the
// log; the scrollback is what says how it went.
const DEFAULT_MAX_FINISHED = 20;

// The longest a schedule sleeps in one stretch. A distant next fire must not
// overflow a 32-bit timer, and re-arming every minute is also what notices a
// clock change (DST above all) within one.
const TIMER_CHUNK_MS = 60_000;

const REAL_TIMERS: CronTimers = {
  now: () => Date.now(),
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (timer) => clearTimeout(timer as NodeJS.Timeout),
};

interface Entry {
  taskType: string;
  def: CronDef;
  schedule: CronSchedule;
  // The next fire, while armed. Cleared when it fires, so the tick after it
  // computes a fresh one.
  nextAt?: number;
  timer?: unknown;
  // The run in flight, while one is — what a tick checks before skipping.
  activeTaskId?: string;
}

interface Run {
  health: SessionHealth;
  terminal: PtyTerminal;
  finishedAt?: number;
}

/**
 * Dispatches and supervises one run per cron tick, for the lifetime of
 * `orchid start`. Nothing here throws after `start`: a script that cannot be
 * spawned fails its run, and a tick that cannot even dispatch is a warning and
 * a gap in the schedule.
 */
export class CronHost {
  readonly #options: CronHostOptions;
  readonly #warn: (message: string) => void;
  readonly #timers: CronTimers;
  readonly #entries: Entry[] = [];
  readonly #runs = new Map<string, Run>();
  // The executions still in flight. Each drops itself when it finishes, so this
  // is what is left to wait for at shutdown and nothing more.
  readonly #inFlight = new Set<Promise<void>>();
  #pty: typeof import("node-pty") | undefined;
  #orchidUrl = "";
  #started = false;
  #stopping = false;

  constructor(options: CronHostOptions) {
    this.#options = options;
    this.#warn = options.warn ?? (() => {});
    this.#timers = options.timers ?? REAL_TIMERS;

    for (const [taskType, def] of Object.entries(options.entries)) {
      this.#entries.push({ taskType, def, schedule: parseCron(def.cron) });
    }
  }

  /**
   * Fails the runs a previous process left open, then arms every schedule.
   * `orchidUrl` is injected as ORCHID_URL, so a script that talks to the API
   * finds this server.
   */
  async start(orchidUrl: string): Promise<void> {
    if (this.#entries.length === 0) return;
    if (this.#started) {
      throw new Error("CronHost is already started.");
    }
    this.#started = true;
    this.#orchidUrl = orchidUrl;

    try {
      this.#pty = await loadNodePty("crons");
    } catch (err) {
      throw new CronError(reason(err), { cause: err });
    }

    await this.#sweep();
    for (const entry of this.#entries) {
      this.#arm(entry);
    }
  }

  // Terminates every running script's process group and waits for its outcome
  // to be recorded: SIGTERM first, SIGKILL for whatever remains.
  async stop(): Promise<void> {
    this.#stopping = true;
    for (const entry of this.#entries) {
      this.#timers.clearTimeout(entry.timer);
      entry.timer = undefined;
    }

    for (const run of this.#runs.values()) {
      run.terminal.kill("SIGTERM");
    }
    const hardKill = setTimeout(() => {
      for (const run of this.#runs.values()) run.terminal.kill("SIGKILL");
    }, this.#options.killTimeoutMs ?? DEFAULT_KILL_TIMEOUT_MS);
    while (this.#inFlight.size > 0) {
      await Promise.all([...this.#inFlight]);
    }
    clearTimeout(hardKill);
  }

  has(taskId: string): boolean {
    return this.#runs.has(taskId);
  }

  // Copies, so a reader cannot mutate host state.
  schedules(): CronHealth[] {
    return this.#entries.map(({ taskType, def, nextAt, activeTaskId }) => ({
      taskType,
      cron: def.cron,
      script: def.script,
      cwd: def.cwd,
      nextAt,
      activeTaskId,
    }));
  }

  // Copies, so a reader cannot mutate host state.
  snapshot(): SessionHealth[] {
    return [...this.#runs.values()].map(({ health, terminal }) => ({
      ...health,
      uptimeMs: terminal.startedAt === undefined ? undefined : Date.now() - terminal.startedAt,
    }));
  }

  // Everything the run has written that is still buffered, oldest first. A
  // finished run's scrollback is kept: it is what says how the tick went.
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

  /**
   * Runs an entry now, outside its schedule, and resolves when the run has
   * finished. The tick rules apply: a run already in flight means this one is
   * skipped with a warning.
   */
  async trigger(taskType: string): Promise<void> {
    const entry = this.#entries.find((candidate) => candidate.taskType === taskType);
    if (entry === undefined) {
      throw new Error(`No cron entry "${taskType}".`);
    }
    if (!this.#started || this.#stopping || this.#pty === undefined) {
      throw new Error("CronHost is not running.");
    }
    await this.#tick(entry);
  }

  #existing(taskId: string): Run {
    const run = this.#runs.get(taskId);
    if (!run) throw new Error(`No cron run "${taskId}".`);
    return run;
  }

  /**
   * A cron run never outlives the process that spawned it, so any still open on
   * the board was left by whatever killed the last one. Failed rather than
   * released: a release would leave it pending, and nothing ever claims a cron
   * run but the tick that dispatched it — the next tick brings a fresh one. A
   * run someone else claimed is theirs, not this host's.
   */
  async #sweep(): Promise<void> {
    const types = new Set(this.#entries.map((entry) => entry.taskType));
    for (const task of this.#options.taskBoard.all()) {
      if (!types.has(task.taskType) || isTerminal(task.status)) continue;
      if (task.status === "running" && !task.claimedBy?.startsWith(CRON_ORIGIN_PREFIX)) {
        continue;
      }
      try {
        await this.#options.runLog.failed(
          { taskId: task.taskId, taskType: task.taskType },
          task.correlationId,
          { reason: "The run did not survive the last `orchid start`." },
        );
      } catch (err) {
        this.#warn(`Cron run "${task.taskId}" could not be failed at boot: ${reason(err)}`);
      }
    }
  }

  // Sleeps toward the entry's next fire in bounded stretches, and ticks when it
  // arrives. Re-derived per stretch, so a fire that lands early costs a check
  // and nothing more.
  #arm(entry: Entry): void {
    if (this.#stopping) return;
    entry.nextAt ??= entry.schedule.next(new Date(this.#timers.now())).getTime();
    const delay = Math.min(Math.max(entry.nextAt - this.#timers.now(), 0), TIMER_CHUNK_MS);
    entry.timer = this.#timers.setTimeout(() => {
      if (this.#timers.now() < entry.nextAt!) {
        this.#arm(entry);
        return;
      }
      entry.nextAt = undefined;
      void this.#tick(entry);
      this.#arm(entry);
    }, delay);
  }

  #tick(entry: Entry): Promise<void> {
    if (this.#stopping) return Promise.resolve();
    if (entry.activeTaskId !== undefined) {
      this.#warn(
        `Cron "${entry.taskType}" skipped a tick: the previous run is still going.`,
      );
      return Promise.resolve();
    }
    const execution = this.#execute(entry).finally(() => this.#inFlight.delete(execution));
    this.#inFlight.add(execution);
    return execution;
  }

  async #execute(entry: Entry): Promise<void> {
    const taskId = uuidv7();
    const run: CronRun = { taskId, taskType: entry.taskType };

    let correlationId: string;
    try {
      correlationId = await this.#options.runLog.dispatched(run);
    } catch (err) {
      this.#warn(`Cron "${entry.taskType}" could not dispatch a run: ${reason(err)}`);
      return;
    }

    entry.activeTaskId = taskId;
    const terminal = new PtyTerminal({ label: taskId, warn: this.#warn });
    const state: Run = {
      terminal,
      health: { taskId, taskType: entry.taskType, status: "running" },
    };
    this.#runs.set(taskId, state);

    // Subscribed before the spawn, so the log opens with the echo of the
    // command that produced everything after it.
    const { recordOutput } = this.#options;
    if (recordOutput !== undefined) {
      terminal.subscribe((chunk) => recordOutput(taskId, chunk));
    }

    try {
      await this.#options.runLog.claimed(run, correlationId);
    } catch (err) {
      // The dispatch landed but the claim did not, so the log is in trouble;
      // spawning would leave a script running work nothing can record. The run
      // stays pending on the board, and the next boot's sweep fails it.
      this.#warn(`Cron run "${taskId}" could not be claimed: ${reason(err)}`);
      this.#finish(entry, state, 1);
      this.#prune();
      return;
    }

    let exited: Promise<number>;
    try {
      exited = terminal.spawn(this.#pty!, {
        command: "node",
        args: [resolve(this.#options.projectRoot, entry.def.script)],
        cwd:
          entry.def.cwd === undefined
            ? this.#options.projectRoot
            : resolve(this.#options.projectRoot, entry.def.cwd),
        env: {
          ...process.env,
          ORCHID_URL: this.#orchidUrl,
          ORCHID_TASK_ID: taskId,
          ORCHID_CORRELATION_ID: correlationId,
        } as Record<string, string>,
      });
    } catch (err) {
      this.#warn(`Cron run "${taskId}" could not start: ${reason(err)}`);
      recordOutput?.(taskId, note(`cron script could not start: ${reason(err)}`));
      this.#finish(entry, state, 1);
      await this.#record(run, correlationId, 1, `The script could not start: ${reason(err)}`);
      this.#prune();
      return;
    }

    const exitCode = await exited;
    this.#finish(entry, state, exitCode);
    await this.#record(run, correlationId, exitCode);
    this.#prune();
  }

  #finish(entry: Entry, state: Run, exitCode: number): void {
    if (entry.activeTaskId === state.health.taskId) {
      entry.activeTaskId = undefined;
    }
    state.health.status = "exited";
    state.health.exitCode = exitCode;
    state.finishedAt = Date.now();
    // A log read after this process is gone has only what is in the output: the
    // exit code beside the terminal on screen went with the process.
    this.#options.recordOutput?.(
      state.health.taskId,
      note(`cron script exited with code ${exitCode}`),
    );
  }

  // The outcome, from the exit code alone. An append that fails is a warning:
  // the run is over either way, and the boot sweep of the next process is what
  // closes a run the log never heard the end of.
  async #record(
    run: CronRun,
    correlationId: string,
    exitCode: number,
    failure?: string,
  ): Promise<void> {
    const { runLog } = this.#options;
    try {
      if (exitCode === 0 && failure === undefined) {
        await runLog.succeeded(run, correlationId, { exitCode });
      } else {
        await runLog.failed(
          run,
          correlationId,
          failure === undefined ? { exitCode } : { exitCode, reason: failure },
        );
      }
    } catch (err) {
      this.#warn(`Cron run "${run.taskId}" could not record its outcome: ${reason(err)}`);
    }
  }

  // Drops the oldest finished runs over the cap. Every finished run's outcome
  // is already recorded, so only the terminal goes.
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

// The host's own word in a recorded log, dim and bracketed so it does not read
// as something the script printed.
function note(text: string): string {
  return `\x1b[2m[orchid] ${text}\x1b[0m\r\n`;
}

function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
