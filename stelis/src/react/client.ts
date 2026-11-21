import { requestJson, reviveEnvelope, reviveOutcome, trimTrailingSlash } from "../client/http.js";
import type { Envelope, EventKind } from "../core/eventsourcing/definitions/event.js";
import type {
  CommandOutcome,
  CommandReceipt,
  PendingCommand,
  PendingQuery,
} from "../core/eventsourcing/definitions/command.js";
import { SSE_CAUGHT_UP, SSE_SNAPSHOT } from "../shared/sse.js";

export { StelisError } from "../client/http.js";
export { reason } from "../shared/reason.js";

export interface StreamStart {
  position: number;
  states: Record<string, unknown>;
}

export interface StelisSnapshot {
  events: readonly Envelope[];
  catchingUp: boolean;
  start?: StreamStart;
}

export type StelisListener = (snapshot: StelisSnapshot) => void;

export interface TerminalRun {
  runId: string;
  status: "running" | "exited";
  reopenable?: boolean;
}

export type TerminalsListener = (terminals: readonly TerminalRun[]) => void;

export interface StelisClientOptions {
  url: string;
  app?: string;
  kinds?: EventKind[];
  /** The `config.ui` entrypoint whose snapshots the stream starts from. */
  snapshot?: string;
}

const ANONYMOUS_UI_ORIGIN = "ui";

export interface SendOptions {
  origin?: string;
  await?: boolean;
}

export class StelisClient {
  readonly url: string;
  readonly origin: string;
  readonly #kinds: EventKind[] | undefined;
  readonly #ui: string | undefined;

  readonly #listeners = new Set<StelisListener>();
  readonly #events: Envelope[] = [];
  #source: EventSource | undefined;
  readonly #terminalListeners = new Set<TerminalsListener>();
  #terminalSource: EventSource | undefined;
  #terminals: readonly TerminalRun[] = [];
  #catchingUp = true;
  #start: StreamStart | undefined;
  #lastPosition = 0;
  #flushing = false;

  constructor(options: StelisClientOptions) {
    this.url = trimTrailingSlash(options.url);
    this.origin = options.app === undefined ? ANONYMOUS_UI_ORIGIN : `ui:${options.app}`;
    this.#kinds = options.kinds;
    this.#ui = options.snapshot;
  }

  subscribe(listener: StelisListener): () => void {
    this.#listeners.add(listener);
    deliver(listener, this.#snapshot());
    this.#connect();
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** Live PTYs on the server; empty while the stream is disconnected. */
  subscribeTerminals(listener: TerminalsListener): () => void {
    this.#terminalListeners.add(listener);
    deliver(listener, this.#terminals);
    this.#connectTerminals();
    return () => {
      this.#terminalListeners.delete(listener);
      if (this.#terminalListeners.size > 0) {
        return;
      }
      this.#terminalSource?.close();
      this.#terminalSource = undefined;
      this.#terminals = [];
    };
  }

  /**
   * Resolves with the outcome once the command's handler ends; with
   * `await: false`, with the receipt once the command is in the log.
   */
  send(pending: PendingCommand, options: SendOptions & { await: false }): Promise<CommandReceipt>;
  send(pending: PendingCommand, options?: SendOptions & { await?: true }): Promise<CommandOutcome>;
  send(pending: PendingCommand, options?: SendOptions): Promise<CommandReceipt | CommandOutcome>;
  async send(
    pending: PendingCommand,
    options: SendOptions = {},
  ): Promise<CommandReceipt | CommandOutcome> {
    const body = JSON.stringify({
      type: pending.type,
      payload: pending.payload,
      origin: options.origin ?? this.origin,
    });
    if (options.await !== false) {
      const outcome = await requestJson<CommandOutcome>(this.url, "/api/commands?await=1", {
        method: "POST",
        body,
      });
      return reviveOutcome(outcome);
    }
    const receipt = await requestJson<CommandReceipt>(this.url, "/api/commands", {
      method: "POST",
      body,
    });
    reviveEnvelope(receipt.command);
    return receipt;
  }

  /** Resolves with the query's answer; nothing reaches the log. */
  async query<Result>(pending: PendingQuery<unknown, Result>): Promise<Result> {
    const input = encodeURIComponent(JSON.stringify(pending.payload));
    return await requestJson<Result>(
      this.url,
      `/api/queries/${encodeURIComponent(pending.type)}?input=${input}`,
    );
  }

  close(): void {
    this.#source?.close();
    this.#source = undefined;
    this.#terminalSource?.close();
    this.#terminalSource = undefined;
  }

  #connectTerminals(): void {
    if (this.#terminalSource !== undefined) {
      return;
    }
    const source = new EventSource(`${this.url}/api/terminals/stream`);
    source.addEventListener("message", (message) => {
      this.#publishTerminals(
        (JSON.parse(message.data as string) as { terminals: TerminalRun[] }).terminals,
      );
    });
    source.addEventListener("error", () => this.#publishTerminals([]));
    this.#terminalSource = source;
  }

  #publishTerminals(terminals: readonly TerminalRun[]): void {
    this.#terminals = terminals;
    for (const listener of this.#terminalListeners) {
      deliver(listener, terminals);
    }
  }

  #connect(): void {
    if (this.#source !== undefined) {
      return;
    }
    const query = new URLSearchParams();
    for (const kind of this.#kinds ?? []) {
      query.append("kinds", kind);
    }
    if (this.#start !== undefined || this.#lastPosition > 0) {
      query.set("from", String(this.#lastPosition));
    } else if (this.#ui !== undefined) {
      query.set("snapshot", this.#ui);
    }
    const suffix = query.size === 0 ? "" : `?${query.toString()}`;
    const source = new EventSource(`${this.url}/api/events/stream${suffix}`, {
      withCredentials: true,
    });
    source.addEventListener("message", (message) => this.#receive(message.data as string));
    source.addEventListener(SSE_SNAPSHOT, (message) => this.#begin(message));
    source.addEventListener(SSE_CAUGHT_UP, () => {
      this.#catchingUp = false;
      this.#schedule();
    });
    this.#source = source;
  }

  #begin(message: MessageEvent): void {
    if (this.#start !== undefined) {
      return;
    }
    const position = Number(message.lastEventId);
    this.#start = { position, states: JSON.parse(message.data as string) as StreamStart["states"] };
    this.#lastPosition = position;
    this.#schedule();
  }

  #receive(data: string): void {
    const event = reviveEnvelope(JSON.parse(data) as Envelope);
    if (event.position <= this.#lastPosition) {
      return;
    }
    this.#lastPosition = event.position;
    this.#events.push(event);
    this.#schedule();
  }

  #schedule(): void {
    if (this.#flushing) {
      return;
    }
    this.#flushing = true;
    onNextFrame(() => {
      this.#flushing = false;
      const snapshot = this.#snapshot();
      for (const listener of this.#listeners) {
        deliver(listener, snapshot);
      }
    });
  }

  #snapshot(): StelisSnapshot {
    return {
      events: this.#events,
      catchingUp: this.#catchingUp,
      ...(this.#start && { start: this.#start }),
    };
  }
}

function onNextFrame(fn: () => void): void {
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => fn());
  } else {
    queueMicrotask(fn);
  }
}

function deliver<Value>(listener: (value: Value) => void, value: Value): void {
  try {
    listener(value);
  } catch (error) {
    reportError(error);
  }
}
