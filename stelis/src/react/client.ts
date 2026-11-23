import {
  requestJson,
  StelisError,
  reviveEnvelope,
  reviveOutcome,
  trimTrailingSlash,
} from "../client/http.js";
import type {
  Envelope,
  EventKind,
} from "../core/eventsourcing/definitions/event.js";
import type {
  CommandOutcome,
  CommandReceipt,
  PendingCommand,
  PendingQuery,
} from "../core/eventsourcing/definitions/command.js";
import {
  LIVE_STREAM_PATH,
  LIVE_STREAM_PROTOCOL,
  tokenProtocol,
  type LiveMessage,
  type LiveRequest,
} from "../shared/live-stream.js";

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

export type StelisToken =
  | string
  | (() => string | undefined | Promise<string | undefined>);

export interface StelisClientOptions {
  url: string;
  app?: string;
  kinds?: EventKind[];
  /** The `config.ui` entrypoint whose snapshots the stream starts from. */
  snapshot?: string;
  /** Read on every connection and request; without one, the page's cookies say who the user is. */
  token?: StelisToken;
}

const ANONYMOUS_UI_ORIGIN = "ui";

const FIRST_RETRY_MS = 500;
const MAX_RETRY_MS = 30_000;

export interface SendOptions {
  origin?: string;
  await?: boolean;
}

export class StelisClient {
  readonly url: string;
  readonly origin: string;
  readonly #kinds: EventKind[] | undefined;
  readonly #ui: string | undefined;
  #token: StelisToken | undefined;

  readonly #listeners = new Set<StelisListener>();
  readonly #events: Envelope[] = [];
  #socket: WebSocket | undefined;
  #opening = false;
  #retry: ReturnType<typeof setTimeout> | undefined;
  #retryMs = FIRST_RETRY_MS;
  #generation = 0;
  readonly #terminalListeners = new Set<TerminalsListener>();
  #terminals: readonly TerminalRun[] = [];
  #catchingUp = true;
  #start: StreamStart | undefined;
  #lastPosition = 0;
  #flushing = false;

  constructor(options: StelisClientOptions) {
    this.url = trimTrailingSlash(options.url);
    this.origin =
      options.app === undefined ? ANONYMOUS_UI_ORIGIN : `ui:${options.app}`;
    this.#kinds = options.kinds;
    this.#ui = options.snapshot;
    this.#token = options.token;
  }

  /** Takes effect from the next connection or request; the open connection stays. */
  setToken(token: StelisToken | undefined): void {
    this.#token = token;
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
    if (this.#terminalListeners.size === 1) {
      this.#request({ type: "terminals", watch: true });
    }
    this.#connect();
    return () => {
      this.#terminalListeners.delete(listener);
      if (this.#terminalListeners.size > 0) {
        return;
      }
      this.#request({ type: "terminals", watch: false });
      this.#terminals = [];
    };
  }

  /**
   * Resolves with the outcome once the command's handler ends; with
   * `await: false`, with the receipt once the command is in the log.
   */
  send(
    pending: PendingCommand,
    options: SendOptions & { await: false },
  ): Promise<CommandReceipt>;
  send(
    pending: PendingCommand,
    options?: SendOptions & { await?: true },
  ): Promise<CommandOutcome>;
  send(
    pending: PendingCommand,
    options?: SendOptions,
  ): Promise<CommandReceipt | CommandOutcome>;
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
      const outcome = await requestJson<CommandOutcome>(
        this.url,
        "/api/commands?await=1",
        {
          method: "POST",
          body,
          token: await this.#currentToken(),
        },
      );
      return reviveOutcome(outcome);
    }
    const receipt = await requestJson<CommandReceipt>(
      this.url,
      "/api/commands",
      {
        method: "POST",
        body,
        token: await this.#currentToken(),
      },
    );
    reviveEnvelope(receipt.command);
    return receipt;
  }

  /** Resolves with the query's answer; nothing reaches the log. */
  async query<Result>(pending: PendingQuery<unknown, Result>): Promise<Result> {
    const input = encodeURIComponent(JSON.stringify(pending.payload));
    return await requestJson<Result>(
      this.url,
      `/api/queries/${encodeURIComponent(pending.type)}?input=${input}`,
      { token: await this.#currentToken() },
    );
  }

  /** A socket to `path` on the API that carries the token the way the stream does. */
  async openSocket(path: string): Promise<WebSocket> {
    const url = this.url.replace(/^http/, "ws") + path;
    const token = await this.#currentToken();
    return token
      ? new WebSocket(url, [LIVE_STREAM_PROTOCOL, tokenProtocol(token)])
      : new WebSocket(url);
  }

  /** Posts a multipart body to `path` on the API, with the token. */
  async postForm(path: string, form: FormData): Promise<unknown> {
    return await requestJson(this.url, path, {
      method: "POST",
      body: form,
      token: await this.#currentToken(),
    });
  }

  get carriesToken(): boolean {
    return this.#token !== undefined;
  }

  /** The file at `path` on the API, fetched with the token. */
  async blob(path: string): Promise<Blob> {
    const token = await this.#currentToken();
    const response = await fetch(`${this.url}${path}`, {
      credentials: "include",
      ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}),
    });
    if (!response.ok) {
      throw new StelisError(
        response.status,
        "unknown",
        `Request to ${path} failed with status ${response.status}.`,
      );
    }
    return await response.blob();
  }

  close(): void {
    this.#generation++;
    clearTimeout(this.#retry);
    this.#retry = undefined;
    this.#opening = false;
    const socket = this.#socket;
    this.#socket = undefined;
    socket?.close();
    this.#retryMs = FIRST_RETRY_MS;
    this.#publishTerminals([]);
  }

  async #currentToken(): Promise<string | undefined> {
    return typeof this.#token === "function"
      ? await this.#token()
      : this.#token;
  }

  #connect(): void {
    if (
      this.#socket !== undefined ||
      this.#opening ||
      this.#retry !== undefined
    ) {
      return;
    }
    const generation = this.#generation;
    let token: ReturnType<Exclude<StelisToken, string>>;
    try {
      token = typeof this.#token === "function" ? this.#token() : this.#token;
    } catch (error) {
      reportError(error);
      this.#reconnectLater();
      return;
    }
    if (!(token instanceof Promise)) {
      this.#open(token);
      return;
    }
    this.#opening = true;
    token.then(
      (resolved) => {
        if (generation === this.#generation) {
          this.#opening = false;
          this.#open(resolved);
        }
      },
      (error: unknown) => {
        if (generation === this.#generation) {
          this.#opening = false;
          reportError(error);
          this.#reconnectLater();
        }
      },
    );
  }

  #open(token: string | undefined): void {
    const protocols = [LIVE_STREAM_PROTOCOL];
    if (token) {
      protocols.push(tokenProtocol(token));
    }
    const socket = new WebSocket(this.#streamUrl(), protocols);
    socket.addEventListener("open", () => {
      this.#retryMs = FIRST_RETRY_MS;
      if (this.#terminalListeners.size > 0) {
        this.#request({ type: "terminals", watch: true });
      }
    });
    socket.addEventListener("message", (message) =>
      this.#receive(message.data as string),
    );
    socket.addEventListener("close", () => {
      if (this.#socket !== socket) {
        return;
      }
      this.#socket = undefined;
      this.#publishTerminals([]);
      this.#reconnectLater();
    });
    this.#socket = socket;
  }

  #reconnectLater(): void {
    const delay = this.#retryMs;
    this.#retryMs = Math.min(delay * 2, MAX_RETRY_MS);
    this.#retry = setTimeout(() => {
      this.#retry = undefined;
      this.#connect();
    }, delay);
  }

  #streamUrl(): string {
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
    return `${this.url.replace(/^http/, "ws")}${LIVE_STREAM_PATH}${suffix}`;
  }

  #request(request: LiveRequest): void {
    if (this.#socket?.readyState === WebSocket.OPEN) {
      this.#socket.send(JSON.stringify(request));
    }
  }

  #publishTerminals(terminals: readonly TerminalRun[]): void {
    if (terminals.length === 0 && this.#terminals.length === 0) {
      return;
    }
    this.#terminals = terminals;
    for (const listener of this.#terminalListeners) {
      deliver(listener, terminals);
    }
  }

  #receive(data: string): void {
    const message = JSON.parse(data) as LiveMessage<Envelope, TerminalRun>;
    switch (message.type) {
      case "snapshot":
        this.#begin(message.position, message.states);
        return;
      case "event":
        this.#append(reviveEnvelope(message.event));
        return;
      case "caught-up":
        this.#catchingUp = false;
        this.#schedule();
        return;
      case "terminals":
        this.#publishTerminals(message.terminals);
        return;
    }
  }

  #begin(position: number, states: StreamStart["states"]): void {
    if (this.#start !== undefined) {
      return;
    }
    this.#start = { position, states };
    this.#lastPosition = position;
    this.#schedule();
  }

  #append(event: Envelope): void {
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
