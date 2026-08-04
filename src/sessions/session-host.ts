// Where a task session lives: one PTY per dispatched task, running the command
// that works it, supervised until it exits and streamed to the dashboard. One
// task, one session, one terminal.
//
// A session runs once: there is no restart policy, and a task whose session died
// without reporting anything is released rather than re-run.

import { resolve } from "node:path";
import { loadNodePty, PtyError, PtyTerminal } from "../pty/pty-terminal.js";
import { isTerminal, type TaskState } from "../tasks/task-fold.js";
import { isReservedTaskType } from "../tasks/task.js";

// One entry in `config.sessionConfig`: the rule that produces sessions, not a
// session itself. Keyed by task type — an entry declares which types it works
// and where, so different types can run in different repositories with their
// own capacity and flags.
export interface SessionConfig {
  // Task types this entry works. Built-in (`orchid.*`) types are excluded
  // regardless: every ask would otherwise spawn an agent to answer it.
  types: string[];
  // Relative to the project root, or absolute. Decides the git context and the
  // checkpoints the session records.
  cwd?: string;
  // Concurrent sessions for this entry; pending tasks beyond it wait, oldest
  // first. Entries fill independently, so one busy repository cannot starve
  // another.
  maxConcurrent?: number;
  // What works the task. There is no `env` prop: a shell runs this, so a variable
  // is set the way it is typed (`ANTHROPIC_MODEL=opus claude -p …`).
  command: SessionCommand;
  // How a finished run of this entry is reopened for a human — the command that
  // reattaches to what the session left behind (`claude --resume` against the
  // session id `command` assigned, a pager over a log). Unlike `command`, a
  // written string runs exactly as written — nothing is appended; a function is
  // handed the task the way a `command` function is. Absent, finished runs
  // cannot be reopened.
  reopen?: SessionCommand;
}

// What a `command` function is given: the task the session is about to work, as
// far as building a command for it needs.
export interface SessionTask
  extends Readonly<
    Pick<TaskState, "taskId" | "taskType" | "input" | "correlationId" | "pipelineId">
  > {
  // The prompt a claim of this task would carry — the task definition's renderer
  // run over this input. Rendered on the first read, so an entry that never asks
  // for it never runs the renderer. Reading it throws for a task type that defines
  // no prompt: a command asking a task to state its work, and a task with nothing
  // to state, is a config at odds with itself, and it fails that session the way
  // any other bad command does.
  readonly prompt: string;
}

// One shell string. Written out where every task of a type is worked the same way,
// and the task id is appended as its last argument; derived per task where it is
// not, and then the string is the whole command line — the function has the task
// id and places it wherever the command it builds takes one, if at all.
export type SessionCommand = string | ((task: SessionTask) => string);

// The claim origin a session injects.
export const SESSION_ORIGIN_PREFIX = "session:";

export function sessionOrigin(taskId: string): string {
  return `${SESSION_ORIGIN_PREFIX}${taskId}`;
}

export type SessionStatus = "running" | "exited";

// The read model `GET /api/sessions` serves.
export interface SessionHealth {
  taskId: string;
  taskType: string;
  status: SessionStatus;
  // The exit code, once the session has exited.
  exitCode?: number;
  // How long the session has been up, while `running`.
  uptimeMs?: number;
}

// Kept as its own name because `config.sessionConfig` is what a project sees
// fail; `PtyError` is the shared cause.
export class SessionError extends PtyError {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "SessionError";
  }
}

// Why `reopen` did not start a terminal — each maps to one HTTP answer.
export type ReopenRefusal =
  | "unknown-task"
  | "not-declared"
  | "not-finished"
  | "already-open"
  | "unavailable";

// A claim given back. The host does not append it itself: what a release means
// on the log belongs to whoever composed the host.
export interface TaskRelease {
  taskId: string;
  reason: string;
}

// What the host needs of the live board. Structural, so a test can drive it
// without a log.
export interface SessionTaskBoard {
  get(taskId: string): TaskState | undefined;
  all(): TaskState[];
  onChange(listener: () => void): () => void;
}

// How long a child gets to exit after SIGTERM before SIGKILL takes it down.
const DEFAULT_KILL_TIMEOUT_MS = 3_000;

// How long an exited session's task has to reach a terminal state before the
// host calls it stranded. A session reports its outcome and only then exits, but
// the board folds that append from the log's live tail, so the exit can arrive
// first. Without the wait every clean shutdown would record a release the task
// did not need.
const DEFAULT_RELEASE_GRACE_MS = 2_000;

// How long a session gets after its task's outcome before it is taken down. The
// outcome is not the session's last act: `orchid success` uploads the completion
// checkpoint after the append that records it, and an agent may still be writing
// its closing summary. Long enough for that, short enough that capacity comes
// back while a human is still looking at the board.
const DEFAULT_COMPLETION_GRACE_MS = 10_000;

// How many exited sessions are kept once their tasks are done. What a session
// last wrote is often the most interesting thing to read, so it is kept for as
// long as memory reasonably allows.
const DEFAULT_MAX_FINISHED = 20;

export interface SessionHostOptions {
  entries: readonly SessionConfig[];
  // What a relative `cwd` resolves against.
  projectRoot: string;
  taskBoard: SessionTaskBoard;
  // The prompt a claim of `taskId` would carry, for a `command` function that
  // builds it into the command line — undefined for a task type that defines none.
  // Called only when one reads `task.prompt`.
  taskPrompt?(taskId: string): string | undefined;
  // Records a claim given back — a crashed session, or the boot sweep.
  onRelease(release: TaskRelease): Promise<void>;
  // Everything a session writes, as it writes it, for a store that keeps it past
  // the session's lifetime. Called from the PTY's data handler, so it must be
  // synchronous and must not throw. Absent, output lives only in the scrollback.
  recordOutput?(taskId: string, chunk: string): void;
  warn?(message: string): void;
  killTimeoutMs?: number;
  releaseGraceMs?: number;
  completionGraceMs?: number;
  maxFinishedSessions?: number;
}

interface Session {
  entry: SessionConfig;
  health: SessionHealth;
  terminal: PtyTerminal;
  // A terminal `reopen` spawned after the run's outcome. It works nothing, so it
  // neither counts against the entry's capacity nor gets the completed-task
  // wind-down: it is open for a human, and it closes when they close it.
  reopened?: boolean;
  // When the session exited, while its state is being kept for reading.
  finishedAt?: number;
  // Set once the task's outcome has landed and this session is being taken down:
  // the timer waiting out the grace, then the one escalating to SIGKILL. Its
  // presence is also what stops a second board change starting the same wind-down
  // again.
  ending?: NodeJS.Timeout;
}

/**
 * Spawns and supervises a task session per dispatched eligible task, for the
 * lifetime of `orchid start`. Nothing here throws after `start`: a session that
 * cannot be spawned is recorded as exited, and a task left stranded by one is
 * released back to pending.
 */
export class SessionHost {
  readonly #options: SessionHostOptions;
  readonly #warn: (message: string) => void;
  readonly #entries: readonly SessionConfig[];
  // taskType → the one entry that works it.
  readonly #byType = new Map<string, SessionConfig>();
  readonly #sessions = new Map<string, Session>();
  // Every task this host has ever spawned for. One spawn per task, ever:
  // anything else is a crash-loop against the same task.
  readonly #attempted = new Set<string>();
  // The supervisions still in flight. Each drops itself when it finishes, so
  // this is what is left to wait for at shutdown and nothing more.
  readonly #runs = new Set<Promise<void>>();
  #pty: typeof import("node-pty") | undefined;
  #orchidUrl = "";
  #unsubscribe: (() => void) | undefined;
  #stopping = false;

  constructor(options: SessionHostOptions) {
    this.#options = options;
    this.#warn = options.warn ?? (() => {});
    this.#entries = options.entries;

    for (const entry of options.entries) {
      for (const type of entry.types) {
        if (this.#byType.has(type)) {
          throw new Error(`Task type "${type}" is claimed by two session entries.`);
        }
        this.#byType.set(type, entry);
      }
    }
  }

  /**
   * Sweeps the tasks a previous process left claimed by a session, then starts
   * spawning for pending work. `orchidUrl` is injected as ORCHID_URL, so a
   * session in a checkout with no orchid config of its own still finds this
   * server.
   */
  async start(orchidUrl: string): Promise<void> {
    if (this.#entries.length === 0) return;
    if (this.#unsubscribe) {
      throw new Error("SessionHost is already started.");
    }
    this.#orchidUrl = orchidUrl;

    try {
      this.#pty = await loadNodePty("sessionConfig");
    } catch (err) {
      throw new SessionError(reason(err), { cause: err });
    }

    await this.#sweep();
    // All three hang off the board: a dispatch is work to spawn for, an outcome
    // ends the session that reported it, and a completion frees an exited
    // session to be dropped.
    this.#unsubscribe = this.#options.taskBoard.onChange(() => {
      this.#endCompleted();
      this.#prune();
      this.#pump();
    });
    this.#pump();
  }

  // Terminates every session's process group and waits for it to go: SIGTERM
  // first, so a session that traps it can finish what it was reporting, SIGKILL
  // for whatever remains.
  async stop(): Promise<void> {
    this.#stopping = true;
    this.#unsubscribe?.();
    this.#unsubscribe = undefined;

    for (const session of this.#sessions.values()) {
      // Shutdown supersedes a wind-down in flight: whatever a session was still
      // being given time for, it does not get it now.
      clearTimeout(session.ending);
      session.terminal.kill("SIGTERM");
    }
    const hardKill = setTimeout(() => {
      for (const session of this.#sessions.values()) session.terminal.kill("SIGKILL");
    }, this.#options.killTimeoutMs ?? DEFAULT_KILL_TIMEOUT_MS);
    // Looped: a supervision that settles a release can outlive the exit that
    // started it, and finishing one must not leave another unawaited.
    while (this.#runs.size > 0) {
      await Promise.all([...this.#runs]);
    }
    clearTimeout(hardKill);
  }

  has(taskId: string): boolean {
    return this.#sessions.has(taskId);
  }

  // Copies, so a reader cannot mutate host state.
  snapshot(): SessionHealth[] {
    return [...this.#sessions.values()].map(({ health, terminal }) => ({
      ...health,
      uptimeMs: terminal.startedAt === undefined ? undefined : Date.now() - terminal.startedAt,
    }));
  }

  // Everything the session has written that is still buffered, oldest first. A
  // finished session's scrollback is kept: it is what says why it finished.
  scrollback(taskId: string): readonly string[] {
    return this.#session(taskId).terminal.scrollback();
  }

  subscribe(taskId: string, listener: (chunk: string) => void): () => void {
    return this.#session(taskId).terminal.subscribe(listener);
  }

  input(taskId: string, data: string): void {
    this.#session(taskId).terminal.input(data);
  }

  resize(taskId: string, cols: number, rows: number): void {
    this.#session(taskId).terminal.resize(cols, rows);
  }

  #session(taskId: string): Session {
    const session = this.#sessions.get(taskId);
    if (!session) throw new Error(`No session for task "${taskId}".`);
    return session;
  }

  // The task types whose entry declares `reopen` — what a dashboard gates its
  // reopen action on.
  reopenableTypes(): string[] {
    return [...this.#byType.entries()]
      .filter(([, entry]) => entry.reopen !== undefined)
      .map(([type]) => type);
  }

  /**
   * Reopens a finished run: spawns its entry's `reopen` command in the run's
   * session slot. A kept session's terminal is reused, so the reopened command
   * appears under the scrollback of the run it revisits; after a prune or a
   * restart a fresh terminal starts from the command echo alone. Returns why
   * nothing was spawned, or undefined once it was — a spawn that then fails is
   * an exited session, the same as anywhere else.
   */
  reopen(taskId: string): ReopenRefusal | undefined {
    const task = this.#options.taskBoard.get(taskId);
    if (task === undefined) return "unknown-task";
    const entry = this.#byType.get(task.taskType);
    if (entry?.reopen === undefined) return "not-declared";
    if (!isTerminal(task.status)) return "not-finished";
    const kept = this.#sessions.get(taskId);
    if (kept !== undefined && kept.health.status === "running") return "already-open";
    if (this.#stopping || this.#pty === undefined) return "unavailable";

    const terminal = kept?.terminal ?? new PtyTerminal({ label: taskId, warn: this.#warn });
    const session: Session = {
      entry,
      terminal,
      reopened: true,
      health: { taskId, taskType: task.taskType, status: "running" },
    };
    this.#sessions.set(taskId, session);

    // A kept terminal is already recorded; recording it again would double every
    // chunk in the log.
    const { recordOutput } = this.#options;
    if (kept === undefined && recordOutput !== undefined) {
      terminal.subscribe((chunk) => recordOutput(taskId, chunk));
    }

    let exited: Promise<number>;
    try {
      exited = terminal.spawn(this.#pty, {
        ...this.#commandFor(entry.reopen, task, "reopen"),
        cwd: this.#cwdFor(entry),
        // No ORCHID_CLAIM_ORIGIN: a reopened terminal works nothing, so it has
        // no claim to speak for.
        env: { ...process.env, ORCHID_URL: this.#orchidUrl } as Record<string, string>,
      });
    } catch (err) {
      this.#warn(`Reopen for task "${taskId}" could not start: ${reason(err)}`);
      recordOutput?.(taskId, note(`reopen could not start: ${reason(err)}`));
      this.#finish(session, 1);
      this.#prune();
      return undefined;
    }

    const run = this.#supervise(session, exited).finally(() => this.#runs.delete(run));
    this.#runs.add(run);
    return undefined;
  }

  /**
   * A task session is ephemeral by construction; the task is not. A `running`
   * task claimed by a session this process cannot possibly still be hosting was
   * stranded by whatever killed the last one, so it goes back to pending.
   */
  async #sweep(): Promise<void> {
    for (const task of this.#options.taskBoard.all()) {
      if (task.status !== "running") continue;
      if (!task.claimedBy?.startsWith(SESSION_ORIGIN_PREFIX)) continue;
      try {
        await this.#release(
          task.taskId,
          "The task session working it did not survive the last `orchid start`.",
        );
      } catch (err) {
        // One task that cannot be handed back is a task left for a human, not a
        // boot that fails with everything else already up.
        this.#warn(`Task "${task.taskId}" could not be released at boot: ${reason(err)}`);
      }
    }
  }

  // Fills every entry that has capacity, oldest task first. Called on each board
  // change and after each exit: re-deriving from scratch is cheap, and it is what
  // keeps this correct as claims and completions land.
  #pump(): void {
    if (this.#stopping || this.#pty === undefined) return;
    for (const entry of this.#entries) {
      let free = (entry.maxConcurrent ?? 1) - this.#runningFor(entry);
      if (free <= 0) continue;
      for (const task of this.#options.taskBoard.all()) {
        if (free <= 0) break;
        if (!this.#eligible(task, entry)) continue;
        this.#spawn(entry, task);
        free -= 1;
      }
    }
  }

  /**
   * Takes down a session whose task has reached its outcome. The work is
   * reported, so the session has nothing left to do — and an interactive agent
   * would otherwise sit at its prompt holding the entry's capacity until a human
   * closed it. What it wrote stays: only the PTY goes, the session's state and
   * scrollback are kept exactly as a crashed one's are, and `#prune` is what
   * eventually drops them.
   */
  #endCompleted(): void {
    if (this.#stopping) return;
    const graceMs = this.#options.completionGraceMs ?? DEFAULT_COMPLETION_GRACE_MS;
    for (const session of this.#sessions.values()) {
      if (session.reopened) continue;
      if (session.health.status !== "running" || session.ending !== undefined) continue;
      const task = this.#options.taskBoard.get(session.health.taskId);
      if (task === undefined || !isTerminal(task.status)) continue;
      session.ending = setTimeout(() => this.#end(session), graceMs);
    }
  }

  // SIGTERM to the whole process group, so a shell in front of the agent does not
  // swallow it, then SIGKILL for whatever ignored it. The task is reported by
  // then, so nothing of the work is lost with the terminal.
  #end(session: Session): void {
    session.terminal.kill("SIGTERM");
    session.ending = setTimeout(
      () => session.terminal.kill("SIGKILL"),
      this.#options.killTimeoutMs ?? DEFAULT_KILL_TIMEOUT_MS,
    );
  }

  #runningFor(entry: SessionConfig): number {
    let count = 0;
    for (const session of this.#sessions.values()) {
      if (session.reopened) continue;
      if (session.entry === entry && session.health.status === "running") count += 1;
    }
    return count;
  }

  #eligible(task: TaskState, entry: SessionConfig): boolean {
    return (
      task.status === "pending" &&
      !this.#attempted.has(task.taskId) &&
      !isReservedTaskType(task.taskType) &&
      this.#byType.get(task.taskType) === entry
    );
  }

  /**
   * The shell string `spec` produces for this task, and what is appended to it.
   * A written `command` gets the task id as its last argument — appended
   * positionally, never spliced into the string, so an id with any character in
   * it still arrives as one argument. A written `reopen` runs exactly as
   * written. A function is handed the task either way and returns the whole
   * command line, so nothing is appended to what it builds. `prop` names the
   * entry property the string came from, for the errors.
   */
  #commandFor(
    spec: SessionCommand,
    task: TaskState,
    prop: "command" | "reopen",
  ): { command: string; args: readonly string[] } {
    if (typeof spec === "string") {
      return { command: spec, args: prop === "command" ? [task.taskId] : [] };
    }

    const produced = spec(this.#sessionTask(task, prop));
    if (typeof produced !== "string" || produced.trim() === "") {
      throw new SessionError(
        `The "${prop}" function in "sessionConfig" returned ${describe(produced)} for task ` +
          `type "${task.taskType}"; it has to return a non-empty shell string.`,
      );
    }
    return { command: produced, args: [] };
  }

  #cwdFor(entry: SessionConfig): string {
    return entry.cwd === undefined
      ? this.#options.projectRoot
      : resolve(this.#options.projectRoot, entry.cwd);
  }

  // A copy, so what a `command` function does with it cannot reach the board, and
  // with the prompt behind a getter: rendering it runs the project's own renderer,
  // which is work — and a throw — that only a command asking for it should get.
  #sessionTask(task: TaskState, prop: "command" | "reopen"): SessionTask {
    const { taskId, taskType, input, correlationId, pipelineId } = task;
    const { taskPrompt } = this.#options;
    return {
      taskId,
      taskType,
      input,
      correlationId,
      pipelineId,
      get prompt(): string {
        if (taskPrompt === undefined) {
          throw new SessionError(
            `This SessionHost was composed without a prompt source, so "${prop}" functions ` +
              `cannot read \`task.prompt\`.`,
          );
        }
        const prompt = taskPrompt(taskId);
        if (prompt === undefined) {
          throw new SessionError(
            `The "${prop}" function in "sessionConfig" read \`task.prompt\`, but task type ` +
              `"${taskType}" defines no \`prompt\` — write one, or build the command from the ` +
              `task's input instead.`,
          );
        }
        return prompt;
      },
    };
  }

  #spawn(entry: SessionConfig, task: TaskState): void {
    const { taskId, taskType } = task;
    const terminal = new PtyTerminal({ label: taskId, warn: this.#warn });
    const session: Session = {
      entry,
      terminal,
      health: { taskId, taskType, status: "running" },
    };
    // Recorded before the spawn can fail: a task whose session could not start
    // has had its one attempt, and the warning is what says so.
    this.#attempted.add(taskId);
    this.#sessions.set(taskId, session);

    // Subscribed before the spawn, so the log opens with the echo of the command
    // that produced everything after it.
    const { recordOutput } = this.#options;
    if (recordOutput !== undefined) {
      terminal.subscribe((chunk) => recordOutput(taskId, chunk));
    }

    let exited: Promise<number>;
    try {
      exited = terminal.spawn(this.#pty!, {
        ...this.#commandFor(entry.command, task, "command"),
        cwd: this.#cwdFor(entry),
        env: {
          ...process.env,
          ORCHID_URL: this.#orchidUrl,
          ORCHID_CLAIM_ORIGIN: sessionOrigin(taskId),
        } as Record<string, string>,
      });
    } catch (err) {
      this.#warn(`Session for task "${taskId}" could not start: ${reason(err)}`);
      recordOutput?.(taskId, note(`session could not start: ${reason(err)}`));
      this.#finish(session, 1);
      this.#prune();
      return;
    }

    const run = this.#supervise(session, exited).finally(() => this.#runs.delete(run));
    this.#runs.add(run);
  }

  async #supervise(session: Session, exited: Promise<number>): Promise<void> {
    const { taskId } = session.health;
    this.#finish(session, await exited);
    try {
      await this.#releaseIfStranded(session);
    } catch (err) {
      this.#warn(`Task "${taskId}" could not be released: ${reason(err)}`);
    }
    this.#prune();
    // A finished session frees its entry's capacity for whatever is waiting.
    this.#pump();
  }

  #finish(session: Session, exitCode: number): void {
    // It is gone, so nothing is left to signal — whether it was told to go or
    // went on its own.
    clearTimeout(session.ending);
    session.ending = undefined;
    session.health.status = "exited";
    session.health.exitCode = exitCode;
    session.finishedAt = Date.now();
    // A log read after this process is gone has only what is in the output: the
    // exit code beside the terminal on screen went with the process.
    this.#options.recordOutput?.(
      session.health.taskId,
      note(`session exited with code ${exitCode}`),
    );
  }

  /**
   * A session that exits without its task reaching an outcome has stranded it:
   * nobody is working it and `claim` cannot re-offer it. A task left `pending` —
   * a command that never claimed — is already claimable and needs nothing; one
   * a human claimed out from under the session is theirs, not this host's.
   */
  async #releaseIfStranded(session: Session): Promise<void> {
    const { taskId, exitCode } = session.health;
    const origin = sessionOrigin(taskId);
    const stranded = () => {
      const task = this.#options.taskBoard.get(taskId);
      return task?.status === "running" && task.claimedBy === origin;
    };
    if (!stranded()) return;

    await this.#settle(() => !stranded());
    if (!stranded()) return;

    await this.#release(
      taskId,
      `The task session exited with code ${exitCode} without reporting an outcome.`,
    );
  }

  async #release(taskId: string, reason: string): Promise<void> {
    await this.#options.onRelease({ taskId, reason });
  }

  // Waits for the board to reach `done`, or for the grace to elapse. What it is
  // really waiting for is the log's live tail: the append that settles this may
  // already have landed.
  #settle(done: () => boolean): Promise<void> {
    const graceMs = this.#options.releaseGraceMs ?? DEFAULT_RELEASE_GRACE_MS;
    return new Promise<void>((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        unsubscribe();
        resolve();
      };
      const timer = setTimeout(finish, graceMs);
      const unsubscribe = this.#options.taskBoard.onChange(() => {
        if (done()) finish();
      });
      if (done()) finish();
    });
  }

  // Drops the oldest finished sessions over the cap, but only those whose task is
  // done: the terminal that explains an outcome must outlive it.
  #prune(): void {
    const finished = [...this.#sessions.values()]
      .filter((session) => session.finishedAt !== undefined)
      .sort((a, b) => a.finishedAt! - b.finishedAt!);
    let excess = finished.length - (this.#options.maxFinishedSessions ?? DEFAULT_MAX_FINISHED);

    for (const session of finished) {
      if (excess <= 0) break;
      const task = this.#options.taskBoard.get(session.health.taskId);
      if (task === undefined || !isTerminal(task.status)) continue;
      this.#sessions.delete(session.health.taskId);
      excess -= 1;
    }
  }
}

// The host's own word in a recorded log, dim and bracketed so it does not read as
// something the session printed.
function note(text: string): string {
  return `\x1b[2m[orchid] ${text}\x1b[0m\r\n`;
}

function describe(value: unknown): string {
  if (typeof value === "string") return "an empty string";
  if (value === undefined) return "nothing";
  if (value === null) return "null";
  return `a ${typeof value}`;
}

function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
