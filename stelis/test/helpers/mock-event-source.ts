import { SSE_CAUGHT_UP, SSE_SNAPSHOT } from "../../src/shared/sse.js";
import type { Envelope } from "../../src/core/eventsourcing/definitions/event.js";

export class MockEventSource extends EventTarget {
  static instances: MockEventSource[] = [];

  static install(): void {
    MockEventSource.instances = [];
    (globalThis as { EventSource?: unknown }).EventSource = MockEventSource;
  }

  static get last(): MockEventSource {
    return MockEventSource.#latest("/api/events/stream");
  }

  static get terminals(): MockEventSource {
    return MockEventSource.#latest("/api/terminals/stream");
  }

  static #latest(path: string): MockEventSource {
    const instance = MockEventSource.instances.findLast((source) => source.url.includes(path));
    if (instance === undefined) {
      throw new Error(`No EventSource was opened on ${path}.`);
    }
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

  deliver(...events: Partial<Envelope>[]): void {
    for (const event of events) {
      this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(event) }));
    }
  }

  publish(data: unknown): void {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(data) }));
  }

  snapshot(position: number, states: Record<string, unknown>): void {
    this.dispatchEvent(
      new MessageEvent(SSE_SNAPSHOT, {
        data: JSON.stringify(states),
        lastEventId: String(position),
      }),
    );
  }

  caughtUp(): void {
    this.dispatchEvent(new MessageEvent(SSE_CAUGHT_UP, { data: "{}" }));
  }
}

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
