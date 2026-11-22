import type { Envelope } from "../core/eventsourcing/definitions/event.js";
import {
  foldRunState,
  isTerminal,
  lifecycleRunId,
  type RunState,
} from "../core/runs/projections/run-fold.js";
import {
  CommandFailed,
  CommandRejected,
  RunCompletionRejected,
  RunFailed,
  RunStarted,
  RunSucceeded,
  ProcessManagerFailed,
} from "../core/system/events/stelis-events.js";
import {
  sessionFromRun,
  type ChatSession,
} from "../core/runs/projections/run-session.js";

export type ActivityStatus =
  | "running"
  | "succeeded"
  | "failed"
  | "recorded"
  | "sent";

export type ActivityKind = "event" | "command" | "run";

export interface ActivityItem {
  id: string;
  kind: ActivityKind;
  entry: Envelope;
  status: ActivityStatus;
  failure: boolean;
  run?: RunState;
  session?: ChatSession;
  finishedAt?: Date;
  events?: readonly Envelope[];
  eventCount?: number;
}

export interface LogItem {
  id: string;
  kind: "log";
  runId: string;
  text: string;
  at: Date;
  lastAt: Date;
}

export type FeedItem = ActivityItem | LogItem;

export type FeedKind = FeedItem["kind"];

export type ActivityFilter = Readonly<Record<FeedKind, boolean>>;

export interface MonitoringSnapshot {
  items: readonly ActivityItem[];
  counts: Readonly<Record<ActivityKind, number>>;
  running: number;
}

const FAILURE_EVENT_TYPES: ReadonlySet<string> = new Set(
  [
    RunCompletionRejected,
    CommandRejected,
    CommandFailed,
    ProcessManagerFailed,
  ].map((def) => def.name),
);

const HIDDEN_EVENT_TYPES: ReadonlySet<string> = new Set(
  [RunStarted, RunSucceeded, RunFailed].map((def) => def.name),
);

export interface MonitoringFold {
  fold(event: Envelope): void;
  snapshot(): MonitoringSnapshot;
}

export function createMonitoring(): MonitoringFold {
  const items: ActivityItem[] = [];
  const rowsByRunId = new Map<string, { index: number; events: Envelope[] }>();
  const steps = new Map<string, number>();
  const counts: Record<ActivityKind, number> = { event: 0, command: 0, run: 0 };
  let running = 0;

  const fold = (event: Envelope) => {
    const runId = lifecycleRunId(event) ?? event.runId;
    const row = runId === undefined ? undefined : rowsByRunId.get(runId);
    if (row === undefined && RunStarted.is(event)) {
      const run = foldRunState(undefined, event)!;
      const own = [event];
      rowsByRunId.set(run.runId, { index: items.length, events: own });
      items.push({
        id: `run-${run.runId}`,
        kind: "run",
        entry: event,
        status: "running",
        failure: false,
        run,
        session: sessionFromRun(run, steps),
        events: own,
        eventCount: 1,
      });
      counts.run++;
      running++;
    } else if (row !== undefined) {
      row.events.push(event);
      const owner = items[row.index]!;
      const next = advanceRun(owner, event, row.events.length);
      if (!isTerminal(owner.run!.status) && isTerminal(next.run!.status)) {
        running--;
      }
      items[row.index] = next;
    }
    if (HIDDEN_EVENT_TYPES.has(event.type)) {
      return;
    }
    const kind = event.kind === "command" ? "command" : "event";
    items.push({
      id: `${event.kind}-${event.id}`,
      kind,
      entry: event,
      status: kind === "command" ? "sent" : "recorded",
      failure: row === undefined && FAILURE_EVENT_TYPES.has(event.type),
    });
    counts[kind]++;
  };

  return {
    fold,
    snapshot: () => ({
      items: [...items],
      counts: { ...counts },
      running,
    }),
  };
}

function advanceRun(
  owner: ActivityItem,
  event: Envelope,
  eventCount: number,
): ActivityItem {
  const run = foldRunState(owner.run, event)!;
  return {
    ...owner,
    run,
    status: run.status,
    failure:
      owner.failure ||
      run.status === "failed" ||
      FAILURE_EVENT_TYPES.has(event.type),
    finishedAt:
      run !== owner.run && isTerminal(run.status)
        ? event.timestamp
        : owner.finishedAt,
    eventCount,
  };
}

export function feedTime(item: FeedItem): Date {
  return item.kind === "log" ? item.at : item.entry.timestamp;
}

export function mergeFeed(
  activity: readonly ActivityItem[],
  logs: readonly LogItem[],
): readonly FeedItem[] {
  if (logs.length === 0) {
    return activity;
  }
  const merged: FeedItem[] = [];
  let a = 0;
  let l = 0;
  while (a < activity.length || l < logs.length) {
    const takeLog =
      a === activity.length ||
      (l < logs.length &&
        logs[l]!.at.getTime() < activity[a]!.entry.timestamp.getTime());
    merged.push(takeLog ? logs[l++]! : activity[a++]!);
  }
  return merged;
}

export function activityTitle(item: ActivityItem): string {
  if (item.run === undefined) {
    return item.entry.type;
  }
  return item.session?.bot ?? item.session?.handler ?? item.run.runType;
}

export function activityRunId(item: ActivityItem): string | undefined {
  return item.run?.runId ?? item.entry.runId;
}

export function activitySource(
  origin: string,
): { kind: string; name?: string } | undefined {
  if (origin === "" || origin === "server") {
    return undefined;
  }
  const colon = origin.indexOf(":");
  if (colon === -1) {
    return { kind: origin };
  }
  return { kind: origin.slice(0, colon), name: origin.slice(colon + 1) };
}
