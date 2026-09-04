import { SSE_CAUGHT_UP } from "../../src/client/sse.js";
import type { Envelope } from "../../src/event-store/event.js";

// Stands in for the browser's `EventSource` so a test drives the frames itself:
// the client is the thing under test, and its batching and dedup are only
// observable when the arrival order is controlled.
export class MockEventSource extends EventTarget {
  static instances: MockEventSource[] = [];

  static install(): void {
    MockEventSource.instances = [];
    (globalThis as { EventSource?: unknown }).EventSource = MockEventSource;
  }

  static get last(): MockEventSource {
    const instance = MockEventSource.instances.at(-1);
    if (instance === undefined) throw new Error("No EventSource was opened.");
    return instance;
  }

  readonly url: string;
  closed = false;

  constructor(url: string) {
    super();
    this.url = url;
    MockEventSource.instances.push(this);
  }

  close(): void {
    this.closed = true;
  }

  // One `data:` frame, as the server writes it, with the envelope's `timestamp`
  // serialised to a string included.
  deliver(...events: Partial<Envelope>[]): void {
    for (const event of events) {
      this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(event) }));
    }
  }

  caughtUp(): void {
    this.dispatchEvent(new MessageEvent(SSE_CAUGHT_UP, { data: "{}" }));
  }
}

// An envelope with only the fields a projection reads filled in.
export function envelope(position: number, type: string, payload: unknown = {}): Partial<Envelope> {
  return {
    id: `e-${position}`,
    kind: "event",
    type,
    payload,
    correlationId: `c-${position}`,
    origin: "test",
    timestamp: new Date(position * 1000).toISOString() as unknown as Date,
    position,
    streamId: "$all",
  };
}
