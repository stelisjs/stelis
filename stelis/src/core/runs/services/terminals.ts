import { reason } from "../../../shared/reason.js";
import type {
  ProcessHandle,
  ProcessHost,
  ProcessSpec,
} from "../ports/processes.js";

export type SessionStatus = "running" | "exited";

export interface SessionHealth {
  runId: string;
  runType: string;
  status: SessionStatus;
  exitCode?: number;
  uptimeMs?: number;
  reopenable?: boolean;
}

export type ReopenRefusal =
  | "unknown-run"
  | "not-declared"
  | "not-finished"
  | "already-open"
  | "unavailable";

export class RunTerminal {
  readonly #label: string;
  readonly #warn: (message: string) => void;
  readonly #listeners = new Set<(chunk: string) => void>();
  #handle: ProcessHandle | undefined;
  #startedAt: number | undefined;

  constructor(label: string, warn: (message: string) => void = () => {}) {
    this.#label = label;
    this.#warn = warn;
  }

  get startedAt(): number | undefined {
    return this.#startedAt;
  }

  spawn(host: ProcessHost, spec: ProcessSpec): Promise<number> {
    let exited: Promise<number>;
    if (this.#handle === undefined) {
      const handle = host.spawn(spec);
      this.#handle = handle;
      for (const chunk of handle.scrollback()) {
        this.#emit(chunk);
      }
      handle.output((chunk) => this.#emit(chunk));
      exited = handle.exited;
    } else {
      exited = this.#handle.respawn(spec);
    }
    this.#startedAt = Date.now();
    return exited.then((code) => {
      this.#startedAt = undefined;
      return code;
    });
  }

  scrollback(): readonly string[] {
    return this.#handle?.scrollback() ?? [];
  }

  subscribe(listener: (chunk: string) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  input(data: string): void {
    this.#handle?.input(data);
  }

  resize(cols: number, rows: number): void {
    this.#handle?.resize(cols, rows);
  }

  kill(signal: string): void {
    this.#handle?.kill(signal);
  }

  #emit(chunk: string): void {
    for (const listener of this.#listeners) {
      try {
        listener(chunk);
      } catch (err) {
        this.#warn(
          `A terminal listener for "${this.#label}" threw: ${reason(err)}`,
        );
      }
    }
  }
}

export interface TerminalHost {
  has(name: string): boolean;
  scrollback(name: string): readonly string[];
  subscribe(name: string, listener: (chunk: string) => void): () => void;
  /** Sends the scrollback to `listener`, then live output until the returned function is called. */
  attach(name: string, listener: (chunk: string) => void): () => void;
  input(name: string, data: string): void;
  resize(name: string, cols: number, rows: number): void;
}

export function replayThenFollow(
  host: Pick<TerminalHost, "scrollback" | "subscribe">,
  name: string,
  listener: (chunk: string) => void,
): () => void {
  for (const chunk of host.scrollback(name)) {
    listener(chunk);
  }
  return host.subscribe(name, listener);
}

export interface SessionTerminals extends TerminalHost {
  snapshot(): SessionHealth[];
  onChange(listener: () => void): () => void;
}

export interface SessionReopens {
  reopen(runId: string): ReopenRefusal | undefined;
}

export type TerminalKey = "enter" | "escape";

const KEYS: Partial<Record<string, TerminalKey>> = {
  "\r": "enter",
  "\x1b": "escape",
};

export function watchKeys(
  host: SessionTerminals,
  pressed: (runId: string, key: TerminalKey) => void,
): SessionTerminals {
  return {
    has: (name) => host.has(name),
    snapshot: () => host.snapshot(),
    onChange: (listener) => host.onChange(listener),
    scrollback: (name) => host.scrollback(name),
    subscribe: (name, listener) => host.subscribe(name, listener),
    attach: (name, listener) => host.attach(name, listener),
    resize: (name, cols, rows) => host.resize(name, cols, rows),
    input: (name, data) => {
      host.input(name, data);
      const key = KEYS[data];
      if (key !== undefined) {
        pressed(name, key);
      }
    },
  };
}

export function combineTerminals(
  hosts: readonly SessionTerminals[],
): SessionTerminals {
  const owner = (name: string): SessionTerminals | undefined =>
    hosts.find((host) => host.has(name));
  const required = (name: string): SessionTerminals => {
    const host = owner(name);
    if (host === undefined) {
      throw new Error(`No terminal for run "${name}".`);
    }
    return host;
  };

  return {
    has: (name) => owner(name) !== undefined,
    snapshot: (): SessionHealth[] => hosts.flatMap((host) => host.snapshot()),
    onChange: (listener) => {
      const unsubscribes = hosts.map((host) => host.onChange(listener));
      return () => unsubscribes.forEach((unsubscribe) => unsubscribe());
    },
    scrollback: (name) => required(name).scrollback(name),
    subscribe: (name, listener) => required(name).subscribe(name, listener),
    attach: (name, listener) => required(name).attach(name, listener),
    input: (name, data) => required(name).input(name, data),
    resize: (name, cols, rows) => required(name).resize(name, cols, rows),
  };
}
