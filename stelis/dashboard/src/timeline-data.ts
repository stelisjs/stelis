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
  const payload = event.payload as { runId?: unknown } | null;
  if (LIFECYCLE.has(event.type) && typeof payload?.runId === "string") {
    return payload.runId;
  }
  return event.runId;
}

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
      addRunEvent(runRow(runId, event.timestamp), event);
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
  for (const row of rows) resolveRow(row, byId);
  return rows.sort(
    (a, b) =>
      b.timestamp.getTime() - a.timestamp.getTime() ||
      (b.events[0]?.position ?? -Infinity) - (a.events[0]?.position ?? -Infinity) ||
      a.id.localeCompare(b.id),
  );
}

function addRunEvent(row: TimelineEntry, event: Envelope): void {
  row.events.push(event);
  row.correlationId ??= event.correlationId;
  row.failure ||= FAILURE_EVENTS.has(event.type);
  row.lastAt = new Date(Math.max(row.lastAt.getTime(), event.timestamp.getTime()));
  if (!row.run && event.timestamp < row.timestamp) row.timestamp = event.timestamp;
}

function resolveRow(row: TimelineEntry, byId: ReadonlyMap<string, Envelope>): void {
  row.events.sort((a, b) => a.position - b.position);
  const start =
    row.kind === "run" ? row.events.find((event) => event.type === "stelis.RunStarted") : undefined;
  row.source = timelineSource((start ?? row.event)?.origin);
  row.workflowName = rowWorkflowName(row, start);
  row.triggerId = (start ?? row.event)?.causationId;
  row.trigger = row.triggerId ? byId.get(row.triggerId) : undefined;
  const terminalType = runTerminalType(row.run);
  row.completedAt = terminalType
    ? row.events.find((event) => event.type === terminalType)?.timestamp
    : undefined;
}

function rowWorkflowName(row: TimelineEntry, start: Envelope | undefined): string | undefined {
  if (row.run?.runType === WORKFLOW_STEP_RUN_TYPE && typeof row.run.input.workflow === "string")
    return row.run.input.workflow;
  return start?.origin.startsWith("workflow:") ? start.origin.slice("workflow:".length) : undefined;
}

function runTerminalType(run: RunState | undefined): string | undefined {
  if (run?.status === "succeeded") return "stelis.RunSucceeded";
  if (run?.status === "failed") return "stelis.RunFailed";
  return undefined;
}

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
