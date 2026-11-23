import type { Timers } from "../ports/timers.js";

const MAX_TIMER_DELAY_MS = 2 ** 31 - 1;

interface Pending {
  at: Date;
  handle: ReturnType<typeof setTimeout>;
}

export class MemoryTimers implements Timers {
  readonly #timers = new Map<string, Pending>();
  readonly #listeners: ((key: string) => void)[] = [];

  onFire(fired: (key: string) => void): void {
    this.#listeners.push(fired);
  }

  set(key: string, at: Date): void {
    this.clear(key);
    const due = at.getTime();
    const handle = setTimeout(
      () => {
        this.#timers.delete(key);
        if (Date.now() < due) {
          this.set(key, at);
          return;
        }
        for (const fired of this.#listeners) {
          fired(key);
        }
      },
      Math.min(Math.max(0, due - Date.now()), MAX_TIMER_DELAY_MS),
    );
    (handle as { unref?: () => void }).unref?.();
    this.#timers.set(key, { at, handle });
  }

  clear(key: string): void {
    clearTimeout(this.#timers.get(key)?.handle);
    this.#timers.delete(key);
  }

  at(key: string): Date | undefined {
    return this.#timers.get(key)?.at;
  }
}
