import { chmodSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { IPty } from "node-pty";
import { killProcessGroup, spawnShellPty, type ShellPtyOptions } from "./shell-pty.js";
import { shellQuote } from "./shell-quote.js";
import { reason } from "../client/http.js";

export const SCROLLBACK_MAX_BYTES = 256 * 1024;

const SIGNAL_EXIT_CODE_BASE = 128;

const RESET_TERMINAL_MODES = "\x1b[?1049l\x1b[?1000;1002;1003;1006l\x1b[?2004l\x1b[?1004l\x1b[?25h";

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

  get startedAt(): number | undefined {
    return this.#startedAt;
  }

  /**
   * Starts `options.command`, returning the promise of its exit code. Throws
   * {@link PtyError} synchronously, before the promise exists, when the PTY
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
      const hint = reason(err).includes("posix_spawnp")
        ? " (if this repeats for every command, node-pty's bundled `spawn-helper` may not be " +
          "executable: `chmod +x` it under node-pty's prebuilds directory)"
        : "";
      throw new PtyError(`${reason(err)}${hint}`, { cause: err });
    }

    this.#pty = proc;
    this.#startedAt = Date.now();
    this.#record(echoOf(options));
    proc.onData((chunk) => this.#record(chunk));

    return new Promise<{ exitCode: number; signal?: number }>((resolve) =>
      proc.onExit(resolve),
    ).then(({ exitCode, signal }) => {
      this.#pty = undefined;
      this.#startedAt = undefined;
      const code = signal ? SIGNAL_EXIT_CODE_BASE + signal : exitCode;
      this.#record(exitNoteOf(code));
      return code;
    });
  }

  scrollback(): readonly string[] {
    return this.#chunks;
  }

  subscribe(listener: (chunk: string) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  input(data: string): void {
    try {
      this.#pty?.write(data);
    } catch {
      return;
    }
  }

  resize(cols: number, rows: number): void {
    try {
      this.#pty?.resize(clampedDimension(cols), clampedDimension(rows));
    } catch {
      return;
    }
  }

  kill(signal: NodeJS.Signals): void {
    killProcessGroup(this.#pty, signal);
  }

  #record(chunk: string): void {
    this.#chunks.push(chunk);
    this.#bytes += Buffer.byteLength(chunk);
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

function echoOf({ command, args = [] }: ShellPtyOptions): string {
  const line = [command, ...args.map(shellQuote)].join(" ");
  return `\x1b[2m$ ${line.replaceAll("\n", "\r\n")}\x1b[0m\r\n`;
}

function exitNoteOf(code: number): string {
  return `${RESET_TERMINAL_MODES}\r\n\x1b[2m[exited: ${code}]\x1b[0m\r\n`;
}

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
    return;
  }
}

function clampedDimension(value: number): number {
  return Number.isFinite(value) ? Math.max(1, Math.floor(value)) : 1;
}
