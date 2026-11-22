import { chmodSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import type { IPty } from "node-pty";
import type {
  ProcessHandle,
  ProcessHost,
  ProcessSpec,
} from "../../core/runs/ports/processes.js";
import { reason } from "../../shared/reason.js";
import { spawnEnv } from "./spawn-env.js";

type NodePty = typeof import("node-pty");

export const SCROLLBACK_MAX_BYTES = 256 * 1024;

const DEFAULT_COLS = 80;
const DEFAULT_ROWS = 24;

const SIGNAL_EXIT_CODE_BASE = 128;

const RESET_TERMINAL_MODES =
  "\x1b[?1049l\x1b[?1000;1002;1003;1006l\x1b[?2004l\x1b[?1004l\x1b[?25h";

// oxlint-disable-next-line no-control-regex
const DEC_PRIVATE_MODES = /\x1b\[\?([\d;]+)([hl])/g;

export class PtyError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "PtyError";
  }
}

export interface PtyProcessHostOptions {
  projectRoot: string;
  configKey: string;
  maxScrollbackBytes?: number;
}

export class PtyProcessHost implements ProcessHost {
  readonly #options: PtyProcessHostOptions;
  #pty: NodePty | undefined;

  constructor(options: PtyProcessHostOptions) {
    this.#options = options;
  }

  spawn(spec: ProcessSpec): ProcessHandle {
    this.#pty ??= loadNodePty(this.#options.configKey);
    return new PtyProcessHandle(
      this.#pty,
      this.#options.projectRoot,
      this.#options.maxScrollbackBytes ?? SCROLLBACK_MAX_BYTES,
      spec,
    );
  }
}

class PtyProcessHandle implements ProcessHandle {
  readonly exited: Promise<number>;
  readonly #nodePty: NodePty;
  readonly #projectRoot: string;
  readonly #maxBytes: number;
  readonly #listeners = new Set<(chunk: string) => void>();
  readonly #chunks: string[] = [];
  readonly #trimmedModes = new Map<string, string>();
  #bytes = 0;
  #pty: IPty | undefined;

  constructor(
    nodePty: NodePty,
    projectRoot: string,
    maxBytes: number,
    spec: ProcessSpec,
  ) {
    this.#nodePty = nodePty;
    this.#projectRoot = projectRoot;
    this.#maxBytes = maxBytes;
    this.exited = this.#run(spec);
  }

  respawn(spec: ProcessSpec): Promise<number> {
    if (this.#pty !== undefined) {
      throw new Error(`PTY "${spec.label}" is already running a command.`);
    }
    return this.#run(spec);
  }

  output(listener: (chunk: string) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  scrollback(): readonly string[] {
    if (this.#trimmedModes.size === 0) {
      return this.#chunks;
    }
    const modes = [...this.#trimmedModes].map(
      ([mode, state]) => `\x1b[?${mode}${state}`,
    );
    return [modes.join(""), ...this.#chunks];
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

  kill(signal: string): void {
    const proc = this.#pty;
    if (proc === undefined) {
      return;
    }
    try {
      process.kill(-proc.pid, signal);
    } catch {
      try {
        proc.kill(signal);
      } catch {
        return;
      }
    }
  }

  #run(spec: ProcessSpec): Promise<number> {
    let proc: IPty;
    try {
      proc = this.#nodePty.spawn("/bin/sh", ["-c", spec.command], {
        name: "xterm-256color",
        cols: DEFAULT_COLS,
        rows: DEFAULT_ROWS,
        cwd: resolve(this.#projectRoot, spec.cwd ?? "."),
        env: spawnEnv(spec.vars),
      });
    } catch (err) {
      const hint = reason(err).includes("posix_spawnp")
        ? " (if this repeats for every command, node-pty's bundled `spawn-helper` may not be " +
          "executable: `chmod +x` it under node-pty's prebuilds directory)"
        : "";
      throw new PtyError(`${reason(err)}${hint}`, { cause: err });
    }

    this.#pty = proc;
    this.#record(echoOf(spec.command));
    proc.onData((chunk) => {
      spec.output?.(chunk);
      this.#record(chunk);
    });

    return new Promise<{ exitCode: number; signal?: number }>((done) =>
      proc.onExit(done),
    ).then(({ exitCode, signal }) => {
      this.#pty = undefined;
      const code = signal ? SIGNAL_EXIT_CODE_BASE + signal : exitCode;
      this.#record(exitNoteOf(code));
      return code;
    });
  }

  #record(chunk: string): void {
    this.#chunks.push(chunk);
    this.#bytes += Buffer.byteLength(chunk);
    while (this.#bytes > this.#maxBytes && this.#chunks.length > 1) {
      const trimmed = this.#chunks.shift()!;
      this.#bytes -= Buffer.byteLength(trimmed);
      this.#keepModes(trimmed);
    }
    for (const listener of this.#listeners) {
      listener(chunk);
    }
  }

  #keepModes(trimmed: string): void {
    for (const [, modes, state] of trimmed.matchAll(DEC_PRIVATE_MODES)) {
      for (const mode of modes!.split(";")) {
        this.#trimmedModes.delete(mode);
        this.#trimmedModes.set(mode, state!);
      }
    }
  }
}

function loadNodePty(configKey: string): NodePty {
  const require = createRequire(import.meta.url);
  let pty: NodePty;
  try {
    pty = require("node-pty") as NodePty;
  } catch (cause) {
    throw new PtyError(
      `\`config.${configKey}\` needs node-pty, an optional dependency that did not install on ` +
        "this machine (it is a native module and needs build tools). " +
        "Run `pnpm rebuild node-pty` (or reinstall with build tools available), " +
        `or remove \`${configKey}\` from the config.`,
      { cause },
    );
  }
  restoreSpawnHelperBit(require);
  return pty;
}

function restoreSpawnHelperBit(require: NodeJS.Require): void {
  try {
    const helper = join(
      dirname(require.resolve("node-pty/package.json")),
      "prebuilds",
      `${process.platform}-${process.arch}`,
      "spawn-helper",
    );
    if ((statSync(helper).mode & 0o111) === 0) {
      chmodSync(helper, 0o755);
    }
  } catch {
    return;
  }
}

function echoOf(command: string): string {
  return `\x1b[2m$ ${command.replaceAll("\n", "\r\n")}\x1b[0m\r\n`;
}

function exitNoteOf(code: number): string {
  return `${RESET_TERMINAL_MODES}\r\n\x1b[2m[exited: ${code}]\x1b[0m\r\n`;
}

function clampedDimension(value: number): number {
  return Number.isFinite(value) ? Math.max(1, Math.floor(value)) : 1;
}
