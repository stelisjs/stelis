/** Wakes the router at a time it chose; setting a key again replaces its time. */
export interface Timers {
  set(key: string, at: Date): void;
  clear(key: string): void;
  onFire(fired: (key: string) => void): void;
}
