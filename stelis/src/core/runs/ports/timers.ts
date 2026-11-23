/** Wakes the router at a time it chose; setting a key again replaces its time. */
export interface Timers {
  set(key: string, at: Date): void;
  clear(key: string): void;
  /** The time `key` is set for, when it is set. */
  at(key: string): Date | undefined;
  /** Adds a listener; every listener hears every key. */
  onFire(fired: (key: string) => void): void;
}
