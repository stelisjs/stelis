import type { Envelope } from "../../src/core/eventsourcing/definitions/event.js";
import type { LiveMessage, LiveRequest } from "../../src/shared/live-stream.js";

export class MockWebSocket extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  static instances: MockWebSocket[] = [];
  static refusing = false;

  static install(): void {
    MockWebSocket.instances = [];
    MockWebSocket.refusing = false;
    (globalThis as { WebSocket?: unknown }).WebSocket = MockWebSocket;
  }

  static get last(): MockWebSocket {
    const instance = MockWebSocket.instances.at(-1);
    if (instance === undefined) {
      throw new Error("No WebSocket was opened.");
    }
    return instance;
  }

  static get watching(): MockWebSocket {
    const instance = MockWebSocket.instances.findLast(
      (socket) => socket.watchesTerminals,
    );
    if (instance === undefined) {
      throw new Error("No WebSocket asked for the terminals list.");
    }
    return instance;
  }

  readonly url: string;
  readonly protocols: string[];
  readonly requests: LiveRequest[] = [];
  readyState = MockWebSocket.CONNECTING;

  constructor(url: string, protocols: string | string[] = []) {
    super();
    this.url = url;
    this.protocols = typeof protocols === "string" ? [protocols] : protocols;
    MockWebSocket.instances.push(this);
    queueMicrotask(() => (MockWebSocket.refusing ? this.close() : this.open()));
  }

  get closed(): boolean {
    return this.readyState === MockWebSocket.CLOSED;
  }

  get watchesTerminals(): boolean {
    return this.requests.at(-1)?.watch ?? false;
  }

  send(data: string): void {
    this.requests.push(JSON.parse(data) as LiveRequest);
  }

  close(): void {
    if (this.closed) {
      return;
    }
    this.readyState = MockWebSocket.CLOSED;
    this.dispatchEvent(new Event("close"));
  }

  open(): void {
    if (this.readyState !== MockWebSocket.CONNECTING) {
      return;
    }
    this.readyState = MockWebSocket.OPEN;
    this.dispatchEvent(new Event("open"));
  }

  drop(): void {
    this.close();
  }

  deliver(...events: Partial<Envelope>[]): void {
    for (const event of events) {
      this.#message({ type: "event", event });
    }
  }

  snapshot(position: number, states: Record<string, unknown>): void {
    this.#message({ type: "snapshot", position, states });
  }

  caughtUp(): void {
    this.#message({ type: "caught-up" });
  }

  terminals(terminals: unknown[]): void {
    this.#message({ type: "terminals", terminals });
  }

  #message(message: LiveMessage): void {
    this.open();
    this.dispatchEvent(
      new MessageEvent("message", { data: JSON.stringify(message) }),
    );
  }
}

export function envelope(
  position: number,
  type: string,
  payload: unknown = {},
): Partial<Envelope> {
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
