// The browser half of the log: one SSE connection per provider, batched into
// snapshots that any number of projections fold independently, plus the two
// writes a UI makes. Framework-free on purpose: the React hooks in `index.ts`
// are a thin wrapper over this, and it is what the tests drive.
//
// Nothing here may import a server module that has runtime dependencies: this
// file is bundled into the browser (see `tests/bundle.test.ts`).

import { requestJson, reviveEnvelope, reviveOutcome, trimTrailingSlash } from "../client/http.js";
import type { Envelope, EventKind, PendingEvent } from "../event-store/event.js";
import type { CommandOutcome, PendingCommand } from "../event-store/command.js";
import { SSE_CAUGHT_UP } from "../client/sse.js";

export { StelisError } from "../client/http.js";

export interface StelisSnapshot {
  // Every event seen so far, in log order. Append-only and mutated in place: a
  // subscriber folds from where it left off rather than re-reducing the whole
  // log on every frame.
  events: readonly Envelope[];
  // False once the server has replayed history and gone live.
  catchingUp: boolean;
}

export type StelisListener = (snapshot: StelisSnapshot) => void;

export interface StelisClientOptions {
  // Base URL of the Stelis server, without a trailing slash.
  url: string;
  // Names this UI in the `origin` of everything it emits.
  app?: string;
  // Which kinds of envelope the stream carries. Defaults to events only.
  kinds?: EventKind[];
}

// The origin a write carries when the provider names no app.
const ANONYMOUS_UI_ORIGIN = "ui";

export interface SendOptions {
  origin?: string;
  // Resolve with the handler's outcome, once it has returned or refused,
  // instead of with the command as appended.
  await?: boolean;
}

export class StelisClient {
  readonly url: string;
  readonly origin: string;
  readonly #kinds: EventKind[] | undefined;

  readonly #listeners = new Set<StelisListener>();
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

  constructor(options: StelisClientOptions) {
    this.url = trimTrailingSlash(options.url);
    this.origin = options.app === undefined ? ANONYMOUS_UI_ORIGIN : `ui:${options.app}`;
    this.#kinds = options.kinds;
  }

  // Attaches a listener, hands it the current snapshot immediately, and opens
  // the connection if this is the first one. Returns an unsubscribe function.
  subscribe(listener: StelisListener): () => void {
    this.#listeners.add(listener);
    listener(this.#snapshot());
    this.#connect();
    return () => {
      this.#listeners.delete(listener);
    };
  }

  async emit(pending: PendingEvent, options: { origin?: string } = {}): Promise<Envelope> {
    const envelope = await requestJson<Envelope>(this.url, "/api/events", {
      method: "POST",
      body: JSON.stringify({
        type: pending.type,
        payload: pending.payload,
        origin: options.origin ?? this.origin,
      }),
    });
    return reviveEnvelope(envelope);
  }

  send(pending: PendingCommand, options?: SendOptions & { await?: false }): Promise<Envelope>;
  send(pending: PendingCommand, options: SendOptions & { await: true }): Promise<CommandOutcome>;
  send(pending: PendingCommand, options?: SendOptions): Promise<Envelope | CommandOutcome>;
  async send(
    pending: PendingCommand,
    options: SendOptions = {},
  ): Promise<Envelope | CommandOutcome> {
    const body = JSON.stringify({
      type: pending.type,
      payload: pending.payload,
      origin: options.origin ?? this.origin,
    });
    if (options.await) {
      const outcome = await requestJson<CommandOutcome>(this.url, "/api/commands?await=1", {
        method: "POST",
        body,
      });
      return reviveOutcome(outcome);
    }
    const envelope = await requestJson<Envelope>(this.url, "/api/commands", {
      method: "POST",
      body,
    });
    return reviveEnvelope(envelope);
  }

  // Completing a task, which is how a UI answers an ask: `emit` refuses
  // lifecycle events by design, so this is the write path for one.
  succeed(taskId: string, data: Record<string, unknown> = {}): Promise<{ orphaned: boolean }> {
    return requestJson(this.url, `/api/tasks/${encodeURIComponent(taskId)}/success`, {
      method: "POST",
      body: JSON.stringify({ data }),
    });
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
    const query = new URLSearchParams();
    for (const kind of this.#kinds ?? []) query.append("kinds", kind);
    const suffix = query.size === 0 ? "" : `?${query.toString()}`;
    const source = new EventSource(`${this.url}/api/events/stream${suffix}`);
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

  #snapshot(): StelisSnapshot {
    return { events: this.#events, catchingUp: this.#catchingUp };
  }

}

// A frame where there is one, a microtask where there is not (Node, and any
// test that runs without a DOM).
function onNextFrame(fn: () => void): void {
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => fn());
  else queueMicrotask(fn);
}
