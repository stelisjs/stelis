import { useEffect, useRef, useState } from "react";
import { reason } from "../shared/reason.js";
import type { RunLogPage } from "../core/runs/ports/run-log.js";
import { ReadLogEntries } from "../core/system/commands/stelis-commands.js";
import { plainText } from "../shared/plain-text.js";
import type { LogItem } from "./chat-monitoring-data.js";
import { useStelisClient } from "./provider.js";
import { ask } from "./system-requests.js";

const POLL_MS = 1_000;

interface LogFeed {
  items: readonly LogItem[];
  hasMore: boolean;
  error?: string;
}

const idle: LogFeed = { items: [], hasMore: false };

interface Entry {
  id: string;
  runId: string;
  chunk: string;
  recordedAt: string;
}

type Page = Omit<RunLogPage, "entries"> & { entries: Entry[] };

export function useRunLogs(enabled: boolean): LogFeed & { loadOlder(): void } {
  const client = useStelisClient();
  const [feed, setFeed] = useState(idle);
  const older = useRef(() => {});

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const byRun = new Map<string, Entry[]>();
    const groups = new Map<string, LogItem>();
    const changed = new Set<string>();
    let newest: string | undefined;
    let oldest: string | undefined;
    let hasMore = false;
    let busy = false;
    let closed = false;
    let failed = false;

    const read = (cursor?: { before: string } | { after: string }) =>
      ask<Page>(client, ReadLogEntries.create(cursor ?? {}));
    const add = (entries: readonly Entry[], where: "start" | "end") => {
      const runs = new Map<string, Entry[]>();
      for (const entry of entries) {
        const added = runs.get(entry.runId) ?? [];
        added.push(entry);
        runs.set(entry.runId, added);
      }
      for (const [runId, added] of runs) {
        const known = byRun.get(runId) ?? [];
        byRun.set(
          runId,
          where === "start" ? [...added, ...known] : [...known, ...added],
        );
        changed.add(runId);
      }
    };
    const publish = (error?: string) => {
      for (const runId of changed) {
        const group = toItem(runId, byRun.get(runId)!);
        if (group === undefined) {
          groups.delete(runId);
        } else {
          groups.set(runId, group);
        }
      }
      changed.clear();
      const items = [...groups.values()].sort(
        (a, b) => a.at.getTime() - b.at.getTime(),
      );
      if (!closed) {
        setFeed({ items, hasMore, error });
      }
    };
    const guarded = async (step: () => Promise<void>) => {
      if (busy) {
        return;
      }
      busy = true;
      const hadMore = hasMore;
      try {
        await step();
        if (changed.size > 0 || hasMore !== hadMore || failed) {
          publish();
        }
        failed = false;
      } catch (failure) {
        failed = true;
        publish(reason(failure));
      } finally {
        busy = false;
      }
    };

    const poll = () =>
      guarded(async () => {
        if (newest === undefined) {
          const page = await read();
          const entries = page.entries.toReversed();
          add(entries, "end");
          newest = entries.at(-1)?.id;
          oldest = entries[0]?.id;
          hasMore = page.hasMore;
          return;
        }
        let after = newest;
        let page: Page;
        do {
          page = await read({ after });
          add(page.entries, "end");
          after = page.entries.at(-1)?.id ?? after;
        } while (page.hasMore && !closed);
        newest = after;
      });

    older.current = () =>
      void guarded(async () => {
        if (oldest === undefined || !hasMore) {
          return;
        }
        const page = await read({ before: oldest });
        const entries = page.entries.toReversed();
        add(entries, "start");
        oldest = entries[0]?.id ?? oldest;
        hasMore = page.hasMore;
      });

    void poll();
    const timer = setInterval(() => void poll(), POLL_MS);
    return () => {
      closed = true;
      clearInterval(timer);
      older.current = () => {};
      setFeed(idle);
    };
  }, [client, enabled]);

  return { ...feed, loadOlder: () => older.current() };
}

function toItem(runId: string, entries: readonly Entry[]): LogItem | undefined {
  const text = plainText(entries.map((entry) => entry.chunk).join("")).trim();
  if (text === "") {
    return undefined;
  }
  return {
    id: `log-${runId}`,
    kind: "log",
    runId,
    text,
    at: new Date(entries[0]!.recordedAt),
    lastAt: new Date(entries.at(-1)!.recordedAt),
  };
}
