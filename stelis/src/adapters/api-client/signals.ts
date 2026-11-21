import type { Signals } from "../../core/runs/ports/signals.js";
import { reason } from "../../shared/reason.js";
import type { ApiClient } from "./client.js";

interface Channel {
  listeners: Set<(message: unknown) => void>;
  stop: () => void;
}

export class ApiSignals implements Signals {
  readonly #client: ApiClient;
  readonly #warn: (message: string) => void;
  readonly #channels = new Map<string, Channel>();
  #published: Promise<void> = Promise.resolve();
  #closed = false;

  constructor(client: ApiClient, options: { warn?: (message: string) => void } = {}) {
    this.#client = client;
    this.#warn = options.warn ?? (() => {});
  }

  publish(channel: string, message: unknown): Promise<void> {
    const sent = this.#published.then(async () => {
      await this.#client.request("POST", `/signals/${encodeURIComponent(channel)}`, {
        body: { message },
      });
    });
    this.#published = sent.catch(() => {});
    return sent;
  }

  subscribe(channel: string, listener: (message: unknown) => void): () => void {
    let open = this.#channels.get(channel);
    if (open === undefined && !this.#closed) {
      const listeners = new Set<(message: unknown) => void>();
      open = {
        listeners,
        stop: this.#client.follow(`/signals/${encodeURIComponent(channel)}`, {
          message: (data) => this.#receive(channel, listeners, data),
        }),
      };
      this.#channels.set(channel, open);
    }
    open?.listeners.add(listener);
    return () => {
      if (open === undefined) {
        return;
      }
      open.listeners.delete(listener);
      if (open.listeners.size === 0 && this.#channels.get(channel) === open) {
        this.#channels.delete(channel);
        open.stop();
      }
    };
  }

  async close(): Promise<void> {
    this.#closed = true;
    for (const { stop } of this.#channels.values()) {
      stop();
    }
    this.#channels.clear();
    await this.#published;
  }

  #receive(channel: string, listeners: Set<(message: unknown) => void>, data: string): void {
    let message: unknown;
    try {
      message = JSON.parse(data);
    } catch {
      return;
    }
    for (const listener of [...listeners]) {
      try {
        listener(message);
      } catch (err) {
        this.#warn(`A listener on "${channel}" threw: ${reason(err)}`);
      }
    }
  }
}
