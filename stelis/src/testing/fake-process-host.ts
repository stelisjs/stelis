import type {
  ProcessHandle,
  ProcessHost,
  ProcessSpec,
} from "../core/runs/ports/processes.js";

/**
 * How a fake process behaves once spawned: the exit code it exits with on its own,
 * `undefined` to keep running until {@link FakeProcess.exit} or a kill, or a throw to
 * refuse to start, as a host that cannot spawn does.
 */
export type FakeProcessScript = (spec: ProcessSpec) => number | undefined;

const SIGNAL_NUMBERS: Record<string, number> = {
  SIGINT: 2,
  SIGKILL: 9,
  SIGTERM: 15,
};

/** One spawn or respawn on a {@link FakeProcessHost}. */
export class FakeProcess {
  readonly spec: ProcessSpec;
  readonly exited: Promise<number>;
  readonly #handle: FakeProcessHandle;
  #exit!: (code: number) => void;
  #running = true;

  constructor(spec: ProcessSpec, handle: FakeProcessHandle) {
    this.spec = spec;
    this.#handle = handle;
    this.exited = new Promise((resolve) => (this.#exit = resolve));
  }

  get running(): boolean {
    return this.#running;
  }

  write(chunk: string): void {
    this.spec.output?.(chunk);
    this.#handle.record(chunk);
  }

  exit(code: number): void {
    if (!this.#running) {
      return;
    }
    this.#running = false;
    this.#exit(code);
  }
}

class FakeProcessHandle implements ProcessHandle {
  readonly exited: Promise<number>;
  readonly #host: FakeProcessHost;
  readonly #listeners = new Set<(chunk: string) => void>();
  readonly #chunks: string[] = [];
  #current: FakeProcess;

  constructor(host: FakeProcessHost, spec: ProcessSpec) {
    this.#host = host;
    this.#current = this.#start(spec);
    this.exited = this.#current.exited;
  }

  respawn(spec: ProcessSpec): Promise<number> {
    if (this.#current.running) {
      throw new Error(`Process "${spec.label}" is still running.`);
    }
    this.#current = this.#start(spec);
    return this.#current.exited;
  }

  output(listener: (chunk: string) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  scrollback(): readonly string[] {
    return this.#chunks;
  }

  input(): void {}

  resize(): void {}

  kill(signal: string): void {
    this.#current.exit(128 + (SIGNAL_NUMBERS[signal] ?? 0));
  }

  record(chunk: string): void {
    this.#chunks.push(chunk);
    for (const listener of this.#listeners) {
      listener(chunk);
    }
  }

  #start(spec: ProcessSpec): FakeProcess {
    const exitCode = this.#host.script(spec);
    const process = new FakeProcess(spec, this);
    this.#host.processes.push(process);
    if (exitCode !== undefined) {
      queueMicrotask(() => process.exit(exitCode));
    }
    return process;
  }
}

/**
 * A {@link ProcessHost} that runs nothing: each spawn and respawn is recorded in
 * `processes` and exits as `script` says, by default at once with 0.
 *
 * ```ts
 * const processes = new FakeProcessHost(() => undefined);
 * const host = new BotSessionHost({ processes, ... });
 * // ... a message arrives and a session starts
 * processes.processes[0].exit(0);
 * ```
 */
export class FakeProcessHost implements ProcessHost {
  readonly processes: FakeProcess[] = [];
  script: FakeProcessScript;

  constructor(script: FakeProcessScript = () => 0) {
    this.script = script;
  }

  get specs(): ProcessSpec[] {
    return this.processes.map((process) => process.spec);
  }

  spawn(spec: ProcessSpec): ProcessHandle {
    return new FakeProcessHandle(this, spec);
  }
}
