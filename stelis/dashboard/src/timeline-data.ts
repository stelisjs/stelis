import { WORKFLOW_STEP_RUN_TYPE, type Envelope, type RunState } from "stelisjs/react";
import type { DashboardState } from "./fold.ts";

export interface TimelineEntry {
  id: string;
  timestamp: Date;
  lastAt: Date;
  kind: "event" | "command" | "run";
  title: string;
  runId?: string;
  runType?: string;
  run?: RunState;
  correlationId?: string;
  failure: boolean;
  completedAt?: Date;
  source?: { label: string };
  workflowName?: string;
  triggerId?: string;
  trigger?: Envelope;
  event?: Envelope;
  events: Envelope[];
}

// Output has no severity. Only recorded failure facts flag a row.
export const FAILURE_EVENTS = new Set([
  "stelis.RunFailed",
  "stelis.RunCompletionRejected",
  "stelis.CommandRejected",
  "stelis.WorkflowStepFailed",
]);
const LIFECYCLE = new Set([
  "stelis.RunStarted",
  "stelis.RunSucceeded",
  "stelis.RunFailed",
  "stelis.RunCompletionRejected",
]);

export function eventRunId(event: Envelope): string | undefined {
  // A run can be started under another run's lineage. Its payload identifies the new run.
  const payload = event.payload as { runId?: unknown } | null;
  if (LIFECYCLE.has(event.type) && typeof payload?.runId === "string") {
    return payload.runId;
  }
  return event.runId;
}

// Every event and command has exactly one timeline row. Runs summarize their
// work, while references to their events link to those rows.
export function timelineEntries(state: DashboardState): TimelineEntry[] {
  const rows: TimelineEntry[] = [];
  const byId = new Map(state.events.map((event) => [event.id, event]));
  const runRows = new Map<string, TimelineEntry>();
  const runRow = (runId: string, timestamp: Date): TimelineEntry => {
    const existing = runRows.get(runId);
    if (existing) return existing;
    const run = state.runs.get(runId);
    const row: TimelineEntry = {
      id: `run-${runId}`,
      kind: "run",
      runId,
      runType: run?.runType,
      run,
      title:
        run?.runType === WORKFLOW_STEP_RUN_TYPE && typeof run.input.command === "string"
          ? run.input.command
          : (run?.runType ?? runId),
      timestamp: run?.startedAt ?? timestamp,
      lastAt: timestamp,
      correlationId: run?.correlationId,
      failure: run?.status === "failed",
      events: [],
    };
    runRows.set(runId, row);
    rows.push(row);
    return row;
  };
  for (const run of state.runs.values()) runRow(run.runId, run.startedAt);
  for (const event of state.events) {
    const runId = eventRunId(event);
    if (runId !== undefined && event.kind !== "command") {
      const row = runRow(runId, event.timestamp);
      row.events.push(event);
      row.correlationId ??= event.correlationId;
      row.failure ||= FAILURE_EVENTS.has(event.type);
      row.lastAt = new Date(Math.max(row.lastAt.getTime(), event.timestamp.getTime()));
      if (!row.run && event.timestamp < row.timestamp) row.timestamp = event.timestamp;
    }
    rows.push({
      id: `event-${event.id}`,
      timestamp: event.timestamp,
      lastAt: event.timestamp,
      kind: event.kind ?? "event",
      title: event.type,
      runId,
      correlationId: event.correlationId,
      failure: FAILURE_EVENTS.has(event.type),
      event,
      events: [event],
    });
  }
  for (const row of rows) {
    row.events.sort((a, b) => a.position - b.position);
    const start =
      row.kind === "run"
        ? row.events.find((event) => event.type === "stelis.RunStarted")
        : undefined;
    row.source = timelineSource((start ?? row.event)?.origin);
    row.workflowName =
      row.run?.runType === WORKFLOW_STEP_RUN_TYPE && typeof row.run.input.workflow === "string"
        ? row.run.input.workflow
        : start?.origin.startsWith("workflow:")
          ? start.origin.slice("workflow:".length)
          : undefined;
    row.triggerId = (start ?? row.event)?.causationId;
    row.trigger = row.triggerId ? byId.get(row.triggerId) : undefined;
    const terminalType =
      row.run?.status === "succeeded"
        ? "stelis.RunSucceeded"
        : row.run?.status === "failed"
          ? "stelis.RunFailed"
          : undefined;
    row.completedAt = terminalType
      ? row.events.find((event) => event.type === terminalType)?.timestamp
      : undefined;
  }
  return rows.sort(
    (a, b) =>
      b.timestamp.getTime() - a.timestamp.getTime() ||
      (b.events[0]?.position ?? -Infinity) - (a.events[0]?.position ?? -Infinity) ||
      a.id.localeCompare(b.id),
  );
}

// Internal writers are not useful source labels.
function timelineSource(origin?: string): TimelineEntry["source"] {
  if (!origin || origin === "server") return undefined;
  if (origin.startsWith("workflow:"))
    return { label: `Workflow ${origin.slice("workflow:".length)}` };
  if (origin.startsWith("bot:")) return { label: `Bot ${origin.slice("bot:".length)}` };
  if (origin.startsWith("trigger:")) return { label: `Trigger ${origin.slice("trigger:".length)}` };
  return { label: `Source ${origin}` };
}

export function shellCommand(entry: TimelineEntry): string | undefined {
  return entry.runType === WORKFLOW_STEP_RUN_TYPE && typeof entry.run?.input.command === "string"
    ? entry.run.input.command
    : undefined;
}

export function entryOutcome(entry: TimelineEntry): string {
  if (entry.kind === "command") return "sent";
  if (entry.kind === "event") return "recorded";
  const status = entry.run?.status;
  return status === "running" ? "is running" : (status ?? "has no recorded status");
}

// Keep the subject attached to its outcome wherever a row is shown.
export function entrySummary(entry: TimelineEntry): string {
  const subject = entry.kind === "command" ? "Command" : entry.kind === "event" ? "Event" : "Run";
  return `${subject} "${entry.title}" ${entryOutcome(entry)}`;
}

export function cappedTitle(title: string): string {
  const singleLine = title.replace(/\s+/g, " ").trim();
  return singleLine.length > 100 ? `${singleLine.slice(0, 99)}…` : singleLine;
}

export function entryKind(entry: TimelineEntry): string {
  return entry.kind === "run" ? "Run" : entry.kind === "command" ? "Command" : "Event";
}

export function compareIds(a: string, b: string): number {
  return BigInt(a) < BigInt(b) ? -1 : BigInt(a) > BigInt(b) ? 1 : 0;
}

export function relatedEntries(
  entries: readonly TimelineEntry[],
  selected: TimelineEntry,
): TimelineEntry[] {
  if (!selected.correlationId) return [];
  return entries.filter(
    (entry) => entry.id !== selected.id && entry.correlationId === selected.correlationId,
  );
}
