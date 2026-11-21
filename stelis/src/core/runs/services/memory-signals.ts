import type { Signals } from "../ports/signals.js";

export class MemorySignals implements Signals {
  readonly #listeners = new Map<string, Set<(message: unknown) => void>>();
  #delivered: Promise<void> = Promise.resolve();

  publish(channel: string, message: unknown): Promise<void> {
    const text = JSON.stringify(message);
    this.#delivered = this.#delivered.then(() => {
      for (const listener of [...(this.#listeners.get(channel) ?? [])]) {
        try {
          listener(JSON.parse(text));
        } catch {}
      }
    });
    return this.#delivered;
  }

  subscribe(channel: string, listener: (message: unknown) => void): () => void {
    const listeners = this.#listeners.get(channel) ?? new Set();
    this.#listeners.set(channel, listeners);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  async close(): Promise<void> {
    this.#listeners.clear();
    await this.#delivered;
  }
}
