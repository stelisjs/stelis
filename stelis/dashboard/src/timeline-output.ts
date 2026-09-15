import { useEffect, useRef, useState } from "react";
import { useStelisClient } from "stelisjs/react";
import { failure, reason } from "./api.ts";
import { compareIds } from "./timeline-data.ts";

export interface RecordedEntry {
  id: string;
  taskId: string;
  chunk: string;
  recordedAt: string;
}

interface OutputPage {
  entries: RecordedEntry[];
  hasMore: boolean;
  available: boolean;
}
interface OutputState {
  entries: RecordedEntry[];
  loading: boolean;
  hasMore: boolean;
  available: boolean;
  error?: string;
}
const EMPTY: OutputState = { entries: [], loading: true, hasMore: false, available: true };

// The newest page on entry, incremental catch-up while live, and older pages on
// demand. Switching filters cancels both requests and discards the old scope.
export function useTimelineOutput(path: string) {
  const client = useStelisClient();
  const [state, setState] = useState<OutputState>(EMPTY);
  const older = useRef<() => void>(() => {});

  useEffect(() => {
    const controller = new AbortController();
    const entries = new Map<string, RecordedEntry>();
    let newest: string | undefined;
    let oldest: string | undefined;
    let polling = false;
    let loadingOlder = false;
    let initialized = false;
    let catchUpTimer: ReturnType<typeof setTimeout> | undefined;
    setState(EMPTY);

    const read = async (cursor?: { before: string } | { after: string }): Promise<OutputPage> => {
      const suffix = cursor
        ? `${path.includes("?") ? "&" : "?"}${new URLSearchParams(cursor)}`
        : "";
      const response = await fetch(`${client.url}${path}${suffix}`, { signal: controller.signal });
      const body: unknown = await response.json();
      if (!response.ok) throw new Error(failure(response, body));
      return body as OutputPage;
    };
    const merge = (page: OutputPage) => {
      for (const entry of page.entries) {
        entries.set(entry.id, entry);
        if (newest === undefined || compareIds(entry.id, newest) > 0) newest = entry.id;
        if (oldest === undefined || compareIds(entry.id, oldest) < 0) oldest = entry.id;
      }
      setState((previous) => {
        if (
          page.entries.length === 0 &&
          previous.error === undefined &&
          previous.available === page.available
        )
          return previous;
        return {
          ...previous,
          entries: [...entries.values()],
          available: page.available,
          error: undefined,
        };
      });
    };
    const failed = (err: unknown) => {
      if (!controller.signal.aborted) setState((previous) => ({ ...previous, error: reason(err) }));
    };
    const poll = async () => {
      if (polling) return;
      polling = true;
      let catchUp = false;
      try {
        const page = await read(initialized ? { after: newest ?? "0" } : undefined);
        if (controller.signal.aborted) return;
        merge(page);
        if (!initialized) {
          initialized = true;
          setState((previous) => ({ ...previous, hasMore: page.hasMore, loading: false }));
        } else {
          catchUp = page.hasMore;
        }
        // Drain a burst page by page before returning to the polling interval.
      } catch (err) {
        failed(err);
        if (!controller.signal.aborted) setState((previous) => ({ ...previous, loading: false }));
      } finally {
        polling = false;
        if (catchUp && !controller.signal.aborted) catchUpTimer = setTimeout(() => void poll(), 0);
      }
    };
    older.current = () => {
      if (loadingOlder || oldest === undefined) return;
      loadingOlder = true;
      setState((previous) => ({ ...previous, loading: true }));
      void read({ before: oldest })
        .then((page) => {
          if (controller.signal.aborted) return;
          merge(page);
          setState((previous) => ({ ...previous, hasMore: page.hasMore }));
        })
        .catch(failed)
        .finally(() => {
          loadingOlder = false;
          if (!controller.signal.aborted) setState((previous) => ({ ...previous, loading: false }));
        });
    };
    void poll();
    const timer = setInterval(() => void poll(), 1_000);
    return () => {
      controller.abort();
      clearInterval(timer);
      clearTimeout(catchUpTimer);
      older.current = () => {};
    };
  }, [client, path]);

  return { ...state, loadOlder: () => older.current() };
}
