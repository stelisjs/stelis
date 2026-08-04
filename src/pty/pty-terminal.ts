// One supervised PTY and everything a terminal over it needs: the run itself,
// the scrollback a late reader catches up from, the listeners a live one
// streams through, and input, resize and kill going the other way.
//
// The unit a PTY-owning host composes. Policy is not here: `SessionHost` is what
// releases the task a finished session stranded.

import { chmodSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { IPty } from "node-pty";
import { killProcessGroup, spawnShellPty, type ShellPtyOptions } from "./shell-pty.js";
import { shellQuote } from "./shell-quote.js";

// Scrollback is a bounded buffer of raw chunks, not lines or bytes: trimming a
// byte buffer can cut an escape sequence in half, so whole oldest chunks are
// dropped instead, capped on their total size.
export const SCROLLBACK_MAX_BYTES = 256 * 1024;

// A failure whose message is already written for a human — the missing node-pty
// above all. `orchid start` turns it into a CliError.
export class PtyError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "PtyError";
  }
}

/**
 * Imports node-pty, which is an optional dependency: a machine without build
 * tools still boots a project that declares nothing needing a PTY. `configKey`
 * names the config that asked for one, so the failure says what to remove.
 */
export async function loadNodePty(configKey: string): Promise<typeof import("node-pty")> {
  try {
    const pty = await import("node-pty");
    restoreSpawnHelperBit();
    return pty;
  } catch (cause) {
    throw new PtyError(
      `\`config.${configKey}\` needs node-pty, an optional dependency that did not install on ` +
        "this machine (it is a native module and needs build tools). " +
        "Run `pnpm rebuild node-pty` (or reinstall with build tools available), " +
        `or remove \`${configKey}\` from the config.`,
      { cause },
    );
  }
}

export interface PtyTerminalOptions {
  // Names this terminal in warnings — a task id.
  label: string;
  warn?(message: string): void;
  maxScrollbackBytes?: number;
}

/**
 * A PTY a terminal can be attached to. Runs one command at a time; a host that
 * runs another through the same instance keeps the scrollback of the one before
 * it, which is the context a human reads a crash by.
 */
export class PtyTerminal {
  readonly #label: string;
  readonly #warn: (message: string) => void;
  readonly #maxBytes: number;
  readonly #listeners = new Set<(chunk: string) => void>();
  readonly #chunks: string[] = [];
  #bytes = 0;
  #pty: IPty | undefined;
  #startedAt: number | undefined;

  constructor(options: PtyTerminalOptions) {
    this.#label = options.label;
    this.#warn = options.warn ?? (() => {});
    this.#maxBytes = options.maxScrollbackBytes ?? SCROLLBACK_MAX_BYTES;
  }

  get running(): boolean {
    return this.#pty !== undefined;
  }

  // When the current run started, while it is running.
  get startedAt(): number | undefined {
    return this.#startedAt;
  }

  /**
   * Starts `options.command`, returning the promise of its exit code. Throws
   * {@link PtyError} — synchronously, before the promise exists — when the PTY
   * cannot be spawned at all, so a host can tell "never started" from "ran and
   * exited" without racing its own status.
   */
  spawn(pty: typeof import("node-pty"), options: ShellPtyOptions): Promise<number> {
    if (this.#pty !== undefined) {
      throw new Error(`PTY "${this.#label}" is already running a command.`);
    }

    let proc: IPty;
    try {
      proc = spawnShellPty(pty, options);
    } catch (err) {
      // pnpm extracts node-pty's prebuilds without the execute bit, and the
      // resulting failure names neither the file nor the fix.
      const hint = reason(err).includes("posix_spawnp")
        ? " (if this repeats for every command, node-pty's bundled `spawn-helper` may not be " +
          "executable — `chmod +x` it under node-pty's prebuilds directory)"
        : "";
      throw new PtyError(`${reason(err)}${hint}`, { cause: err });
    }

    this.#pty = proc;
    this.#startedAt = Date.now();
    // What ran, ahead of what it wrote. A terminal showing output alone leaves a
    // reader to guess which command produced it — and these are commands nobody
    // typed: a config wrote them and a host derived the arguments.
    this.#record(echoOf(options));
    proc.onData((chunk) => this.#record(chunk));

    return new Promise<{ exitCode: number; signal?: number }>((resolve) =>
      proc.onExit(resolve),
    ).then(({ exitCode, signal }) => {
      this.#pty = undefined;
      this.#startedAt = undefined;
      // A signal death reports the way a shell would, 128 + signal: node-pty's
      // own exitCode is 0 then, and 0 has to keep meaning success.
      const code = signal ? 128 + signal : exitCode;
      this.#record(exitNoteOf(code));
      return code;
    });
  }

  // Everything written that is still buffered, oldest first, as the raw chunks
  // it was written in.
  scrollback(): readonly string[] {
    return this.#chunks;
  }

  // Live output from now on. Returns the unsubscribe.
  subscribe(listener: (chunk: string) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  // Keystrokes into the PTY. Silently dropped while nothing is running: typing
  // into a dead terminal does nothing, as it should. The try covers the window
  // between the process exiting and `onExit` clearing the handle — both calls
  // throw on an exited PTY, and they are reached from a ws message handler,
  // where a throw is an uncaught exception for the whole process.
  input(data: string): void {
    try {
      this.#pty?.write(data);
    } catch {
      // Died mid-keystroke.
    }
  }

  // The PTY has to be told the terminal's size or anything full-screen wraps
  // wrong. Bad numbers are clamped rather than thrown: they come off a socket.
  resize(cols: number, rows: number): void {
    try {
      this.#pty?.resize(dimension(cols), dimension(rows));
    } catch {
      // Died mid-resize.
    }
  }

  // Signals the whole process group, so a shell in front of the real program
  // does not swallow it. A no-op when nothing is running.
  kill(signal: NodeJS.Signals): void {
    killProcessGroup(this.#pty, signal);
  }

  #record(chunk: string): void {
    this.#chunks.push(chunk);
    this.#bytes += Buffer.byteLength(chunk);
    // The newest chunk always stays, even alone over the cap.
    while (this.#bytes > this.#maxBytes && this.#chunks.length > 1) {
      this.#bytes -= Buffer.byteLength(this.#chunks.shift()!);
    }
    for (const listener of this.#listeners) {
      try {
        listener(chunk);
      } catch (err) {
        this.#warn(`A terminal listener for "${this.#label}" threw: ${reason(err)}`);
      }
    }
  }
}

// The command line as a human would have typed it, dim and prefixed like a shell
// prompt so it reads as the echo it is: the shell string, then the arguments
// appended to it, quoted the way `"$@"` passes them. A command can be multi-line
// (a prompt goes on one), and a bare newline in a PTY moves down without
// returning, so every line gets its carriage return.
function echoOf({ command, args = [] }: ShellPtyOptions): string {
  const line = [command, ...args.map(shellQuote)].join(" ");
  return `\x1b[2m$ ${line.replaceAll("\n", "\r\n")}\x1b[0m\r\n`;
}

// A program killed mid-run leaves the terminal in whatever state it switched to,
// and a terminal replaying the scrollback inherits it. Undone here so a finished
// terminal stays readable: out of the alternate screen first — it has no
// scrollback, so a viewer left there sees one frozen frame, while the normal
// buffer underneath holds everything written before the program went full-screen
// — then mouse tracking and friends, and how the run ended, dim like the echo.
// The last full-screen frame is given up by that switch; it stays readable as
// text wherever the recorded output goes.
function exitNoteOf(code: number): string {
  return (
    "\x1b[?1049l\x1b[?1000;1002;1003;1006l\x1b[?2004l\x1b[?1004l\x1b[?25h" +
    `\r\n\x1b[2m[exited: ${code}]\x1b[0m\r\n`
  );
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
