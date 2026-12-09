import { useEffect, useRef } from "react";

export function useAutosave<T>(
  value: T,
  save: (value: T) => Promise<boolean>,
  delay = 600,
) {
  const snapshot = JSON.stringify(value);
  const latest = useRef({ value, snapshot, save });
  const saved = useRef(snapshot);
  const tried = useRef(snapshot);
  const running = useRef(false);
  const again = useRef(false);
  useEffect(() => {
    latest.current = { value, snapshot, save };
  });
  const flush = useRef(async (retry: boolean) => {
    const current = latest.current;
    if (
      current.snapshot === saved.current ||
      (!retry && current.snapshot === tried.current)
    ) {
      return;
    }
    if (running.current) {
      again.current = true;
      return;
    }
    running.current = true;
    tried.current = current.snapshot;
    try {
      if (await current.save(current.value)) {
        saved.current = current.snapshot;
      }
    } finally {
      running.current = false;
      if (again.current) {
        again.current = false;
        void flush.current(false);
      }
    }
  });
  useEffect(() => {
    const timer = setTimeout(() => void flush.current(false), delay);
    return () => clearTimeout(timer);
  }, [snapshot, delay]);
  useEffect(() => () => void flush.current(false), []);
  return () => flush.current(true);
}
