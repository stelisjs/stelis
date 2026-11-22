import type { Timers } from "../ports/timers.js";

const MAX_TIMER_DELAY_MS = 2 ** 31 - 1;

export class MemoryTimers implements Timers {
  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>();
  #fired: (key: string) => void = () => {};

  onFire(fired: (key: string) => void): void {
    this.#fired = fired;
  }

  set(key: string, at: Date): void {
    this.clear(key);
    const due = at.getTime();
    const timer = setTimeout(
      () => {
        this.#timers.delete(key);
        if (Date.now() < due) {
          this.set(key, at);
          return;
        }
        this.#fired(key);
      },
      Math.min(Math.max(0, due - Date.now()), MAX_TIMER_DELAY_MS),
    );
    (timer as { unref?: () => void }).unref?.();
    this.#timers.set(key, timer);
  }

  clear(key: string): void {
    clearTimeout(this.#timers.get(key));
    this.#timers.delete(key);
  }
}
