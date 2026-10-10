import type { Envelope } from "../event-store/event.js";
import { foldRunState, isTerminal, lifecycleRunId, type RunState } from "../runs/run-fold.js";
import {
  CommandRejected,
  RunCompletionRejected,
  RunFailed,
  RunStarted,
  RunSucceeded,
  WorkflowFailed,
} from "../stelisEvents.js";
import { sessionFromRun, type ChatSession } from "./run-session.js";

export type ActivityStatus = "running" | "succeeded" | "failed" | "recorded" | "sent";

/** One line of the activity feed: a run summarised from its lifecycle, or a single event or command. */
export interface ActivityItem {
  id: string;
  kind: "run" | "event" | "command";
  // The row's own entry: a run's start, or the event or command itself.
  entry: Envelope;
  status: ActivityStatus;
  failure: boolean;
  run?: RunState;
  session?: ChatSession;
  finishedAt?: Date;
  // A run's events in log order, lifecycle included. Shared and appended to, so
  // only the first `eventCount` belong to this version of the row.
  events?: readonly Envelope[];
  eventCount?: number;
}

export type ActivityFilter = "all" | "runs" | "events" | "failures";

export interface MonitoringSnapshot {
  // Oldest first.
  items: readonly ActivityItem[];
  counts: Readonly<Record<ActivityFilter, number>>;
  running: number;
}

// Failures no run row stands for; a run's own failures show on its row.
const FAILURE_EVENT_TYPES: ReadonlySet<string> = new Set(
  [RunCompletionRejected, CommandRejected, WorkflowFailed].map((def) => def.name),
);

const HIDDEN_EVENT_TYPES: ReadonlySet<string> = new Set(
  [RunStarted, RunSucceeded, RunFailed].map((def) => def.name),
);

/**
 * Folds the log into the feed, one event at a time. Mutable because the feed is
 * appended to in batches; `snapshot` hands out a fresh array so React sees each
 * batch as a change, and a row that changes is replaced, never edited.
 */
export interface MonitoringFold {
  fold(event: Envelope): void;
  snapshot(): MonitoringSnapshot;
}

export function createMonitoring(): MonitoringFold {
  const items: ActivityItem[] = [];
  // runId → the run's row in `items`, and its events.
  const rows = new Map<string, { index: number; events: Envelope[] }>();
  const steps = new Map<string, number>();
  let runs = 0;
  let events = 0;
  let failures = 0;
  let running = 0;

  const fold = (event: Envelope) => {
    const runId = lifecycleRunId(event) ?? event.runId;
    const row = runId === undefined ? undefined : rows.get(runId);
    if (row === undefined && RunStarted.is(event)) {
      const run = foldRunState(undefined, event)!;
      const own = [event];
      rows.set(run.runId, { index: items.length, events: own });
      items.push({
        id: `run-${run.runId}`,
        kind: "run",
        entry: event,
        status: "running",
        failure: false,
        run,
        session: sessionFromRun(run, event.origin, steps),
        events: own,
        eventCount: 1,
      });
      runs++;
      running++;
    } else if (row !== undefined) {
      const owner = items[row.index]!;
      const run = foldRunState(owner.run, event)!;
      const failure =
        owner.failure || run.status === "failed" || FAILURE_EVENT_TYPES.has(event.type);
      if (failure && !owner.failure) failures++;
      if (!isTerminal(owner.run!.status) && isTerminal(run.status)) running--;
      row.events.push(event);
      items[row.index] = {
        ...owner,
        run,
        status: run.status,
        failure,
        finishedAt:
          run !== owner.run && isTerminal(run.status) ? event.timestamp : owner.finishedAt,
        eventCount: row.events.length,
      };
    }
    if (HIDDEN_EVENT_TYPES.has(event.type)) return;
    const command = event.kind === "command";
    const failure = row === undefined && FAILURE_EVENT_TYPES.has(event.type);
    items.push({
      id: `${event.kind}-${event.id}`,
      kind: command ? "command" : "event",
      entry: event,
      status: command ? "sent" : "recorded",
      failure,
    });
    events++;
    if (failure) failures++;
  };

  return {
    fold,
    snapshot: () => ({
      items: [...items],
      counts: { all: runs + events, runs, events, failures },
      running,
    }),
  };
}

export function matchesFilter(item: ActivityItem, filter: ActivityFilter): boolean {
  switch (filter) {
    case "all":
      return true;
    case "runs":
      return item.kind === "run";
    case "events":
      return item.kind !== "run";
    case "failures":
      return item.failure;
  }
}

export function activityTitle(item: ActivityItem): string {
  if (item.run === undefined) return item.entry.type;
  return item.session?.bot ?? item.session?.workflow ?? item.run.runType;
}

/** The run a row is, or belongs to. */
export function activityRunId(item: ActivityItem): string | undefined {
  return item.run?.runId ?? item.entry.runId;
}

/** Who wrote the entry, split from the origin's `kind:name` shape. Internal writers have no source. */
export function activitySource(origin: string): { kind: string; name?: string } | undefined {
  if (origin === "" || origin === "server") return undefined;
  const colon = origin.indexOf(":");
  if (colon === -1) return { kind: origin };
  return { kind: origin.slice(0, colon), name: origin.slice(colon + 1) };
}
