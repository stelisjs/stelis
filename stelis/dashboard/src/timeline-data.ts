import { WORKFLOW_STEP_TASK_TYPE, type Envelope, type TaskState } from "stelisjs/react";
import type { DashboardState } from "./fold.ts";

export interface TimelineEntry {
  id: string;
  timestamp: Date;
  lastAt: Date;
  kind: "event" | "command" | "task";
  title: string;
  taskId?: string;
  taskType?: string;
  task?: TaskState;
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

export function eventTaskId(event: Envelope): string | undefined {
  // A run can be started under another run's lineage. Its payload identifies the new run.
  const payload = event.payload as { taskId?: unknown } | null;
  if (LIFECYCLE.has(event.type) && typeof payload?.taskId === "string") {
    return payload.taskId;
  }
  return event.taskId;
}

// Every event and command has exactly one timeline row. Runs summarize their
// work, while references to their events link to those rows.
export function timelineEntries(state: DashboardState): TimelineEntry[] {
  const rows: TimelineEntry[] = [];
  const byId = new Map(state.events.map((event) => [event.id, event]));
  const runs = new Map<string, TimelineEntry>();
  const run = (taskId: string, timestamp: Date): TimelineEntry => {
    const existing = runs.get(taskId);
    if (existing) return existing;
    const task = state.tasks.get(taskId);
    const row: TimelineEntry = {
      id: `task-${taskId}`,
      kind: "task",
      taskId,
      taskType: task?.taskType,
      task,
      title:
        task?.taskType === WORKFLOW_STEP_TASK_TYPE && typeof task.input.command === "string"
          ? task.input.command
          : (task?.taskType ?? taskId),
      timestamp: task?.startedAt ?? timestamp,
      lastAt: timestamp,
      correlationId: task?.correlationId,
      failure: task?.status === "failed",
      events: [],
    };
    runs.set(taskId, row);
    rows.push(row);
    return row;
  };
  for (const task of state.tasks.values()) run(task.taskId, task.startedAt);
  for (const event of state.events) {
    const taskId = eventTaskId(event);
    if (taskId !== undefined && event.kind !== "command") {
      const row = run(taskId, event.timestamp);
      row.events.push(event);
      row.correlationId ??= event.correlationId;
      row.failure ||= FAILURE_EVENTS.has(event.type);
      row.lastAt = new Date(Math.max(row.lastAt.getTime(), event.timestamp.getTime()));
      if (!row.task && event.timestamp < row.timestamp) row.timestamp = event.timestamp;
    }
    rows.push({
      id: `event-${event.id}`,
      timestamp: event.timestamp,
      lastAt: event.timestamp,
      kind: event.kind ?? "event",
      title: event.type,
      taskId,
      correlationId: event.correlationId,
      failure: FAILURE_EVENTS.has(event.type),
      event,
      events: [event],
    });
  }
  for (const row of rows) {
    row.events.sort((a, b) => a.position - b.position);
    const start =
      row.kind === "task"
        ? row.events.find((event) => event.type === "stelis.RunStarted")
        : undefined;
    row.source = timelineSource((start ?? row.event)?.origin);
    row.workflowName =
      row.task?.taskType === WORKFLOW_STEP_TASK_TYPE && typeof row.task.input.workflow === "string"
        ? row.task.input.workflow
        : start?.origin.startsWith("workflow:")
          ? start.origin.slice("workflow:".length)
          : undefined;
    row.triggerId = (start ?? row.event)?.causationId;
    row.trigger = row.triggerId ? byId.get(row.triggerId) : undefined;
    const terminalType =
      row.task?.status === "succeeded"
        ? "stelis.RunSucceeded"
        : row.task?.status === "failed"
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
  return entry.taskType === WORKFLOW_STEP_TASK_TYPE && typeof entry.task?.input.command === "string"
    ? entry.task.input.command
    : undefined;
}

export function entryOutcome(entry: TimelineEntry): string {
  if (entry.kind === "command") return "sent";
  if (entry.kind === "event") return "recorded";
  const status = entry.task?.status;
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
  return entry.kind === "task" ? "Run" : entry.kind === "command" ? "Command" : "Event";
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
