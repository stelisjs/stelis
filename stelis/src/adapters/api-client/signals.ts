import type { Signals } from "../../core/runs/ports/signals.js";
import type { ApiClient } from "./client.js";
import type { MachineSocket } from "./machine-socket.js";

export class ApiSignals implements Signals {
  readonly #client: ApiClient;
  readonly #socket: Pick<MachineSocket, "subscribe" | "publish">;
  readonly #subscriptions = new Set<() => void>();
  #published: Promise<void> = Promise.resolve();
  #closed = false;

  constructor(
    client: ApiClient,
    socket: Pick<MachineSocket, "subscribe" | "publish">,
  ) {
    this.#client = client;
    this.#socket = socket;
  }

  publish(channel: string, message: unknown): Promise<void> {
    const sent = this.#published.then(async () => {
      if (!this.#socket.publish(channel, message)) {
        await this.#client.request(
          "POST",
          `/signals/${encodeURIComponent(channel)}`,
          {
            body: { message },
          },
        );
      }
    });
    this.#published = sent.catch(() => {});
    return sent;
  }

  subscribe(channel: string, listener: (message: unknown) => void): () => void {
    if (this.#closed) {
      return () => {};
    }
    const unsubscribe = this.#socket.subscribe(channel, listener);
    const subscription = () => {
      this.#subscriptions.delete(subscription);
      unsubscribe();
    };
    this.#subscriptions.add(subscription);
    return subscription;
  }

  async close(): Promise<void> {
    this.#closed = true;
    for (const unsubscribe of [...this.#subscriptions]) {
      unsubscribe();
    }
    await this.#published;
  }
}
