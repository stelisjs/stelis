// The browser half of the log: one SSE connection per provider, batched into
// snapshots that any number of projections fold independently, plus the two
// writes a UI makes. Framework-free on purpose — the React hooks in `index.ts`
// are a thin wrapper over this, and it is what the tests drive.
//
// Nothing here may import a server module that has runtime dependencies: this
// file is bundled into the browser (see `tests/bundle.test.ts`).

import type { Envelope, PendingEvent } from "../event-store/event.js";
import { SSE_CAUGHT_UP } from "../utils/sse.js";

// What the server sends when a request is rejected. `details` carries the zod
// issues behind an invalid payload or completion — the reason a form has
// something to show the user.
export class OrchidError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "OrchidError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface OrchidSnapshot {
  // Every event seen so far, in log order. Append-only and mutated in place: a
  // subscriber folds from where it left off rather than re-reducing the whole
  // log on every frame.
  events: readonly Envelope[];
  // False once the server has replayed history and gone live.
  catchingUp: boolean;
}

export type OrchidListener = (snapshot: OrchidSnapshot) => void;

export interface OrchidClientOptions {
  // Base URL of the Orchid server, without a trailing slash.
  url: string;
  // Names this UI in the `origin` of everything it emits.
  app?: string;
}

// The origin an emit carries when the provider names no app.
const ANONYMOUS_UI_ORIGIN = "ui";

export class OrchidClient {
  readonly url: string;
  readonly origin: string;

  readonly #listeners = new Set<OrchidListener>();
  // The whole log is retained so a projection mounted later still folds from
  // position 0. Bounded by the log, which is what a localhost tool can afford; a
  // per-hook cursor and a server-side window is the way out of that.
  readonly #events: Envelope[] = [];
  #source: EventSource | undefined;
  #catchingUp = true;
  // Highest position folded in. A stream resumed with `Last-Event-ID` starts
  // after it, so an overlapping replay cannot be folded twice.
  // Positions are assumed only to grow: wiping the log under an open UI leaves
  // it showing the old state until the page is reloaded.
  #lastPosition = 0;
  #flushing = false;

  constructor(options: OrchidClientOptions) {
    this.url = options.url.replace(/\/+$/, "");
    this.origin = options.app === undefined ? ANONYMOUS_UI_ORIGIN : `ui:${options.app}`;
  }

  // Attaches a listener, hands it the current snapshot immediately, and opens
  // the connection if this is the first one. Returns an unsubscribe function.
  subscribe(listener: OrchidListener): () => void {
    this.#listeners.add(listener);
    listener(this.#snapshot());
    this.#connect();
    return () => {
      this.#listeners.delete(listener);
    };
  }

  async emit(pending: PendingEvent, options: { origin?: string } = {}): Promise<Envelope> {
    const envelope = await this.#post<Envelope>("/api/events", {
      type: pending.type,
      payload: pending.payload,
      origin: options.origin ?? this.origin,
    });
    return reviveEnvelope(envelope);
  }

  // Completing a task, which is how a UI answers an ask: `emit` refuses
  // lifecycle events by design, so this is the write path for one.
  succeed(taskId: string, data: Record<string, unknown> = {}): Promise<{ orphaned: boolean }> {
    return this.#post(`/api/tasks/${encodeURIComponent(taskId)}/success`, { data });
  }

  // Drops the connection, keeping the log already folded. Not terminal: a later
  // `subscribe` reopens and resumes, which is what React's development
  // double-mount does to every provider.
  close(): void {
    this.#source?.close();
    this.#source = undefined;
  }

  #connect(): void {
    if (this.#source !== undefined) return;
    // No `?from=` cursor: the server prefers an explicit one over
    // `Last-Event-ID`, and the browser's own reconnects only send the header.
    // A replay that overlaps what is already folded is dropped by position.
    const source = new EventSource(`${this.url}/api/events/stream`);
    source.addEventListener("message", (message) => this.#receive(message.data as string));
    source.addEventListener(SSE_CAUGHT_UP, () => {
      this.#catchingUp = false;
      this.#schedule();
    });
    this.#source = source;
  }

  #receive(data: string): void {
    const event = reviveEnvelope(JSON.parse(data) as Envelope);
    if (event.position <= this.#lastPosition) return;
    this.#lastPosition = event.position;
    this.#events.push(event);
    this.#schedule();
  }

  // Replay frames arrive one macrotask apart, so notifying per event would mean
  // a render per event. Coalescing into a frame keeps the initial fold to one.
  #schedule(): void {
    if (this.#flushing) return;
    this.#flushing = true;
    onNextFrame(() => {
      this.#flushing = false;
      const snapshot = this.#snapshot();
      for (const listener of this.#listeners) listener(snapshot);
    });
  }

  #snapshot(): OrchidSnapshot {
    return { events: this.#events, catchingUp: this.#catchingUp };
  }

  async #post<T>(path: string, body: unknown): Promise<T> {
    const response = await fetch(`${this.url}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const parsed: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
      const { code, message, details } =
        (parsed as { error?: { code?: string; message?: string; details?: unknown } } | undefined)
          ?.error ?? {};
      throw new OrchidError(
        response.status,
        code ?? "unknown",
        message ?? `Request to ${path} failed with status ${response.status}.`,
        details,
      );
    }
    return parsed as T;
  }
}

// `timestamp` crosses as an ISO string; the envelope type says Date, and a
// reducer comparing timestamps would otherwise be comparing strings.
function reviveEnvelope(event: Envelope): Envelope {
  event.timestamp = new Date(event.timestamp);
  return event;
}

// A frame where there is one, a microtask where there is not (Node, and any
// test that runs without a DOM).
function onNextFrame(fn: () => void): void {
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => fn());
  else queueMicrotask(fn);
}
