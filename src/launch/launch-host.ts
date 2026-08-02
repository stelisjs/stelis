// Where the commands `config.launch` declares run: one supervised PTY each, a
// restart per the entry's policy, and the scrollback + live stream the dashboard
// terminal renders. Orchid has no opinion about what a launched command does —
// a claiming agent loop, a watcher, a one-shot migration.
//
// A PTY rather than a pipe: `claude` checks `isTTY`, and so do most tools with
// progress output. `node-pty` is an optional dependency, imported only when a
// project declares entries, so a machine without build tools still boots a
// project that declares none.
//
// Spawning and killing are the shared PTY unit's: an entry's `command` is one
// shell string, and shutdown signals the group. What lives here is the
// supervision around that — restart policy, health, scrollback.

import { chmodSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import type { IPty } from "node-pty";
import { DEFAULT_BACKOFF, sleep, type FeederBackoff } from "../feeders/feeder-host.js";
import { killProcessGroup, spawnShellPty } from "../pty/shell-pty.js";

// One entry in `config.launch`.
export interface LaunchEntry {
  name: string;
  // One shell string, written the way it would be typed — `pnpm tsc --watch`,
  // `DATABASE_URL=$ORCHID_DB pnpm migrate`. Shutdown signals the process group,
  // so a compound command whose last program wants a graceful SIGTERM should
  // `exec` it (`setup && exec worker`).
  command: string;
  // Relative to the project root, or absolute. Not decoration: `orchid claim`
  // reads git context from its cwd, so this is what decides which repository's
  // tasks a worker takes.
  cwd?: string;
  // "always" for a loop that should not stay down, "on-failure" for a command
  // whose clean exit means it finished, "never" for a one-shot.
  restart?: "always" | "on-failure" | "never";
}

// `restarting` covers the wait before the next attempt; `stopped` is an entry
// whose policy does not relaunch it, or one the host took down.
export type LaunchStatus = "running" | "restarting" | "stopped";

// The read model `GET /api/launch` serves.
export interface LaunchHealth {
  name: string;
  status: LaunchStatus;
  restarts: number;
  // The last exit's code, once there has been one.
  exitCode?: number;
  // How long the current run has been up, while `running`.
  uptimeMs?: number;
}

// A failure whose message is already written for a human — the missing
// node-pty above all. `orchid start` turns it into a CliError.
export class LaunchError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "LaunchError";
  }
}

// Scrollback is a bounded buffer of raw chunks, not lines or bytes: trimming a
// byte buffer can cut an escape sequence in half, so whole oldest chunks are
// dropped instead, capped on their total size.
const SCROLLBACK_MAX_BYTES = 256 * 1024;

// The restart delay after a first exit, the cap it doubles up to, and how long
// an entry has to run before the next exit starts the sequence over — the
// feeders' schedule, applied to launched commands.
export type LaunchBackoff = FeederBackoff;

// How long a child gets to exit after SIGTERM before SIGKILL takes it down —
// `orchid start` shutdown must leave no surviving child.
const DEFAULT_KILL_TIMEOUT_MS = 3_000;

export interface LaunchHostOptions {
  entries: readonly LaunchEntry[];
  // What a relative `cwd` resolves against.
  projectRoot: string;
  warn?(message: string): void;
  backoff?: LaunchBackoff;
  killTimeoutMs?: number;
}

interface EntryState {
  entry: LaunchEntry;
  health: LaunchHealth;
  pty?: IPty;
  startedAt?: number;
  chunks: string[];
  bytes: number;
  listeners: Set<(chunk: string) => void>;
}

/**
 * Supervises the commands a project declared, for the lifetime of
 * `orchid start`. Nothing here throws after `start`: an entry that exits is
 * relaunched per its policy or recorded as stopped, and the process stays up.
 */
export class LaunchHost {
  readonly #options: LaunchHostOptions;
  readonly #warn: (message: string) => void;
  readonly #backoff: Required<LaunchBackoff>;
  readonly #states = new Map<string, EntryState>();
  #controller: AbortController | undefined;
  #loops: Promise<void>[] = [];

  constructor(options: LaunchHostOptions) {
    this.#options = options;
    this.#warn = options.warn ?? (() => {});
    this.#backoff = { ...DEFAULT_BACKOFF, ...options.backoff };

    for (const entry of options.entries) {
      if (this.#states.has(entry.name)) {
        throw new Error(`Duplicate launch entry name: "${entry.name}".`);
      }
      this.#states.set(entry.name, {
        entry,
        health: { name: entry.name, status: "stopped", restarts: 0 },
        chunks: [],
        bytes: 0,
        listeners: new Set(),
      });
    }
  }

  // Launches every entry. `orchidUrl` is injected as ORCHID_URL, so a worker in
  // a checkout with no orchid config of its own still finds this server.
  async start(orchidUrl: string): Promise<void> {
    if (this.#states.size === 0) return;
    if (this.#controller) {
      throw new Error("LaunchHost is already started.");
    }

    let pty: typeof import("node-pty");
    try {
      pty = await import("node-pty");
      restoreSpawnHelperBit();
    } catch (cause) {
      throw new LaunchError(
        "`config.launch` needs node-pty, an optional dependency that did not install on " +
          "this machine (it is a native module and needs build tools). " +
          "Run `pnpm rebuild node-pty` (or reinstall with build tools available), " +
          "or remove `launch` from the config.",
        { cause },
      );
    }

    const controller = new AbortController();
    this.#controller = controller;
    this.#loops = [...this.#states.values()].map((state) =>
      this.#supervise(state, pty, orchidUrl, controller.signal),
    );
  }

  // Terminates every entry's process group and waits for its loop to leave:
  // SIGTERM first, so a worker can report the task it holds, SIGKILL for
  // whatever remains.
  async stop(): Promise<void> {
    this.#controller?.abort();
    this.#controller = undefined;
    const loops = this.#loops;
    this.#loops = [];

    for (const state of this.#states.values()) killProcessGroup(state.pty, "SIGTERM");
    const hardKill = setTimeout(() => {
      for (const state of this.#states.values()) killProcessGroup(state.pty, "SIGKILL");
    }, this.#options.killTimeoutMs ?? DEFAULT_KILL_TIMEOUT_MS);
    await Promise.all(loops);
    clearTimeout(hardKill);
  }

  has(name: string): boolean {
    return this.#states.has(name);
  }

  // Copies, so a reader cannot mutate host state.
  snapshot(): LaunchHealth[] {
    return [...this.#states.values()].map(({ health, startedAt }) => ({
      ...health,
      uptimeMs: startedAt === undefined ? undefined : Date.now() - startedAt,
    }));
  }

  // Everything the entry has written that is still buffered, oldest first, as
  // the raw chunks it was written in. Survives a restart: the run before the
  // current one is the context a human reads a crash by.
  scrollback(name: string): readonly string[] {
    return this.#state(name).chunks;
  }

  // Live output from now on. Returns the unsubscribe.
  subscribe(name: string, listener: (chunk: string) => void): () => void {
    const { listeners } = this.#state(name);
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  // Keystrokes into the entry's PTY. Silently dropped while it is not running:
  // typing into a dead terminal does nothing, as it should. The try covers the
  // window between the process exiting and `onExit` clearing the handle — both
  // calls throw on an exited PTY, and they are reached from a ws message
  // handler, where a throw is an uncaught exception for the whole process.
  input(name: string, data: string): void {
    try {
      this.#state(name).pty?.write(data);
    } catch {
      // Died mid-keystroke.
    }
  }

  // The PTY has to be told the terminal's size or anything full-screen wraps
  // wrong. Bad numbers are clamped rather than thrown: they come off a socket.
  resize(name: string, cols: number, rows: number): void {
    try {
      this.#state(name).pty?.resize(dimension(cols), dimension(rows));
    } catch {
      // Died mid-resize.
    }
  }

  #state(name: string): EntryState {
    const state = this.#states.get(name);
    if (!state) throw new Error(`No launch entry named "${name}".`);
    return state;
  }

  async #supervise(
    state: EntryState,
    pty: typeof import("node-pty"),
    orchidUrl: string,
    signal: AbortSignal,
  ): Promise<void> {
    const { entry, health } = state;
    let delay = this.#backoff.firstMs;

    while (!signal.aborted) {
      const startedAt = Date.now();
      const exitCode = await this.#run(state, pty, orchidUrl);
      health.exitCode = exitCode;
      if (signal.aborted) break;

      const relaunch =
        (entry.restart ?? "always") === "always" ||
        (entry.restart === "on-failure" && exitCode !== 0);
      if (!relaunch) break;

      if (Date.now() - startedAt >= this.#backoff.healthyMs) delay = this.#backoff.firstMs;
      health.restarts += 1;
      health.status = "restarting";
      this.#warn(`Launch "${entry.name}" exited with code ${exitCode} — restarting in ${delay}ms.`);
      await sleep(delay, signal);
      delay = Math.min(delay * 2, this.#backoff.maxMs);
    }

    health.status = "stopped";
  }

  // One run of the command, resolving with its exit code. A PTY that cannot be
  // spawned at all reads as a failed run, so `on-failure` retries it and a
  // broken node-pty does not take the host's loop down; a command naming a
  // program that does not exist is the shell's own 127 exit.
  async #run(
    state: EntryState,
    pty: typeof import("node-pty"),
    orchidUrl: string,
  ): Promise<number> {
    const { entry, health } = state;
    let proc: IPty;
    try {
      proc = spawnShellPty(pty, {
        command: entry.command,
        cwd:
          entry.cwd === undefined
            ? this.#options.projectRoot
            : resolve(this.#options.projectRoot, entry.cwd),
        env: {
          ...process.env,
          ORCHID_URL: orchidUrl,
          // A claim made from inside this entry records where it came from, so
          // the dashboard can link a running task back to this terminal.
          ORCHID_CLAIM_ORIGIN: `launch:${entry.name}`,
        } as Record<string, string>,
      });
    } catch (err) {
      // pnpm extracts node-pty's prebuilds without the execute bit, and the
      // resulting failure names neither the file nor the fix.
      const hint = reason(err).includes("posix_spawnp")
        ? " (if this repeats for every entry, node-pty's bundled `spawn-helper` may not be " +
          "executable — `chmod +x` it under node-pty's prebuilds directory)"
        : "";
      this.#warn(`Launch "${entry.name}" could not start: ${reason(err)}${hint}`);
      return 1;
    }

    state.pty = proc;
    state.startedAt = Date.now();
    health.status = "running";
    proc.onData((chunk) => this.#record(state, chunk));

    const { exitCode } = await new Promise<{ exitCode: number }>((resolve) =>
      proc.onExit(resolve),
    );
    state.pty = undefined;
    state.startedAt = undefined;
    return exitCode;
  }

  #record(state: EntryState, chunk: string): void {
    state.chunks.push(chunk);
    state.bytes += Buffer.byteLength(chunk);
    // The newest chunk always stays, even alone over the cap.
    while (state.bytes > SCROLLBACK_MAX_BYTES && state.chunks.length > 1) {
      state.bytes -= Buffer.byteLength(state.chunks.shift()!);
    }
    for (const listener of state.listeners) {
      try {
        listener(chunk);
      } catch (err) {
        this.#warn(`A terminal listener for "${state.entry.name}" threw: ${reason(err)}`);
      }
    }
  }
}

// pnpm extracts node-pty's prebuilds without the execute bit, and without it
// every spawn fails with an opaque `posix_spawnp failed`. Restored here so a
// fresh install works; nothing to do on platforms without the helper (Windows),
// or when an install actually built from source.
function restoreSpawnHelperBit(): void {
  try {
    const require = createRequire(import.meta.url);
    const helper = join(
      dirname(require.resolve("node-pty/package.json")),
      "prebuilds",
      `${process.platform}-${process.arch}`,
      "spawn-helper",
    );
    if ((statSync(helper).mode & 0o111) === 0) chmodSync(helper, 0o755);
  } catch {
    // No helper to fix.
  }
}

function dimension(value: number): number {
  return Number.isFinite(value) ? Math.max(1, Math.floor(value)) : 1;
}

function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
