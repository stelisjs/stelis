// Where feeders run inside `orchid start`: one supervised loop each, a restart
// with exponential backoff after a crash, and the health snapshot the dashboard
// reads. The transport a feeder emits and reads through is the caller's, injected
// as `context`.

import type { FeederContext, FeederDef } from "./feeder.js";

// `stopped` is a feeder whose `start` returned on its own, or one the host took
// down — neither is restarted. `crashed` covers the moment a crash is being
// recorded, `restarting` the wait before the next attempt.
export type FeederStatus = "running" | "crashed" | "restarting" | "stopped";

export interface FeederHealth {
  name: string;
  status: FeederStatus;
  crashes: number;
  lastError?: string;
  // How long until the next attempt, while `crashed` or `restarting`.
  restartInMs?: number;
}

export interface FeederCrash {
  name: string;
  error: string;
  restartInMs: number;
}

// The restart delay after a first crash, the cap it doubles up to, and how long a
// feeder has to run before the next crash starts the sequence over.
export interface FeederBackoff {
  firstMs?: number;
  maxMs?: number;
  healthyMs?: number;
}

// Exported for the launch host, which restarts what it supervises the same way.
export const DEFAULT_BACKOFF: Required<FeederBackoff> = {
  firstMs: 1_000,
  maxMs: 60_000,
  healthyMs: 60_000,
};

export interface FeederHostOptions {
  feeders: readonly FeederDef[];
  // What a feeder runs against, built per attempt. `signal` is aborted when that
  // attempt ends, whether by shutdown or by a crash.
  context(feeder: FeederDef, signal: AbortSignal): FeederContext;
  // Records a crash on the bus. Awaited before the restart is scheduled, so the
  // event is in the log before the next attempt runs.
  onCrash?(crash: FeederCrash): void | Promise<void>;
  warn?(message: string): void;
  backoff?: FeederBackoff;
}

/**
 * Supervises the feeders a project declared. Nothing here throws at its caller: a
 * feeder that crashes is recorded, announced through `onCrash` and restarted, and
 * the process stays up.
 */
export class FeederHost {
  readonly #feeders: readonly FeederDef[];
  readonly #context: FeederHostOptions["context"];
  readonly #onCrash: FeederHostOptions["onCrash"];
  readonly #warn: (message: string) => void;
  readonly #backoff: Required<FeederBackoff>;
  readonly #health = new Map<string, FeederHealth>();
  #controller: AbortController | undefined;
  #loops: Promise<void>[] = [];

  constructor(options: FeederHostOptions) {
    this.#feeders = options.feeders;
    this.#context = options.context;
    this.#onCrash = options.onCrash;
    this.#warn = options.warn ?? (() => {});
    this.#backoff = { ...DEFAULT_BACKOFF, ...options.backoff };

    for (const feeder of this.#feeders) {
      if (this.#health.has(feeder.name)) {
        throw new Error(`Duplicate feeder name: "${feeder.name}".`);
      }
      this.#health.set(feeder.name, { name: feeder.name, status: "stopped", crashes: 0 });
    }
  }

  // Starts every feeder. Returns as soon as they are launched — a feeder's loop is
  // its own, and the process serves requests while they run.
  start(): void {
    if (this.#controller) {
      throw new Error("FeederHost is already started.");
    }
    const controller = new AbortController();
    this.#controller = controller;
    this.#loops = this.#feeders.map((feeder) => this.#supervise(feeder, controller.signal));
  }

  // Aborts every feeder's signal and waits for its loop to leave. A feeder that
  // ignores its signal holds this open, which is deliberate: the alternative is
  // tearing the log out from under a running emit.
  async stop(): Promise<void> {
    this.#controller?.abort();
    this.#controller = undefined;
    const loops = this.#loops;
    this.#loops = [];
    await Promise.all(loops);
  }

  // The read model `GET /api/feeders` serves; copies, so a reader cannot mutate it.
  snapshot(): FeederHealth[] {
    return [...this.#health.values()].map((health) => ({ ...health }));
  }

  async #supervise(feeder: FeederDef, signal: AbortSignal): Promise<void> {
    let delay = this.#backoff.firstMs;

    while (!signal.aborted) {
      const startedAt = Date.now();
      this.#update(feeder.name, { status: "running", restartInMs: undefined });

      try {
        await this.#attempt(feeder, signal);
        this.#update(feeder.name, { status: "stopped" });
        return;
      } catch (err) {
        if (signal.aborted) break;
        // A feeder that ran healthily before failing starts the sequence over,
        // rather than inheriting the delay of an old crash.
        if (Date.now() - startedAt >= this.#backoff.healthyMs) delay = this.#backoff.firstMs;

        const error = reason(err);
        const crashes = (this.#health.get(feeder.name)?.crashes ?? 0) + 1;
        this.#update(feeder.name, {
          status: "crashed",
          crashes,
          lastError: error,
          restartInMs: delay,
        });
        this.#warn(`Feeder "${feeder.name}" crashed: ${error} — restarting in ${delay}ms.`);
        await this.#announce({ name: feeder.name, error, restartInMs: delay });

        this.#update(feeder.name, { status: "restarting" });
        await sleep(delay, signal);
        delay = Math.min(delay * 2, this.#backoff.maxMs);
      }
    }

    this.#update(feeder.name, { status: "stopped", restartInMs: undefined });
  }

  // One run of a feeder, with a signal of its own: aborting it once the attempt is
  // over stops whatever a crashed feeder left behind (a timer, a fetch) before the
  // restart adds more of it.
  async #attempt(feeder: FeederDef, signal: AbortSignal): Promise<void> {
    const attempt = new AbortController();
    try {
      await feeder.start(this.#context(feeder, AbortSignal.any([signal, attempt.signal])));
    } finally {
      attempt.abort();
    }
  }

  // A crash the bus could not be told about must not stop the restart — the
  // warning is the fallback record.
  async #announce(crash: FeederCrash): Promise<void> {
    try {
      await this.#onCrash?.(crash);
    } catch (err) {
      this.#warn(`Could not record the crash of feeder "${crash.name}": ${reason(err)}`);
    }
  }

  #update(name: string, changes: Partial<FeederHealth>): void {
    const health = this.#health.get(name);
    if (health) Object.assign(health, changes);
  }
}

// Resolves after `ms`, or as soon as `signal` aborts.
export function sleep(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done);
  });
}

function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
