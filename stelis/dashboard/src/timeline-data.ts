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
  source?: { label: string; runId?: string };
  workflowName?: string;
  triggerId?: string;
  trigger?: Envelope;
  event?: Envelope;
  events: Envelope[];
}

// Output has no severity. Only recorded failure facts flag a row.
export const FAILURE_EVENTS = new Set([
  "stelis.TaskFailed",
  "stelis.TaskCompletionRejected",
  "stelis.CommandRejected",
  "stelis.WorkflowStepFailed",
  "stelis.AskAbandoned",
]);
const LIFECYCLE = new Set([
  "stelis.TaskDispatched",
  "stelis.TaskClaimed",
  "stelis.TaskSucceeded",
  "stelis.TaskFailed",
  "stelis.TaskCompletionRejected",
]);

export function eventTaskId(event: Envelope): string | undefined {
  // A dispatch can be emitted by a parent task. Its payload identifies the new run.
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
      timestamp: task?.dispatchedAt ?? timestamp,
      lastAt: timestamp,
      correlationId: task?.correlationId,
      failure: task?.status === "failed",
      events: [],
    };
    runs.set(taskId, row);
    rows.push(row);
    return row;
  };
  for (const task of state.tasks.values()) run(task.taskId, task.dispatchedAt);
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
    const dispatch =
      row.kind === "task"
        ? row.events.find((event) => event.type === "stelis.TaskDispatched")
        : undefined;
    const origin = (dispatch ?? row.event)?.origin;
    row.source = timelineSource(state, runs, origin);
    row.workflowName =
      row.task?.taskType === WORKFLOW_STEP_TASK_TYPE && typeof row.task.input.workflow === "string"
        ? row.task.input.workflow
        : dispatch?.origin.startsWith("workflow:")
          ? dispatch.origin.slice("workflow:".length)
          : undefined;
    row.triggerId = (dispatch ?? row.event)?.causationId;
    row.trigger = row.triggerId ? byId.get(row.triggerId) : undefined;
    const terminalType =
      row.task?.status === "succeeded"
        ? "stelis.TaskSucceeded"
        : row.task?.status === "failed"
          ? "stelis.TaskFailed"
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

// Internal writers are not useful source labels. Hosted writers identify the
// actual run so their events can lead directly to its command and log.
function timelineSource(
  state: DashboardState,
  runs: ReadonlyMap<string, TimelineEntry>,
  origin?: string,
): TimelineEntry["source"] {
  if (!origin || origin === "server") return undefined;
  if (origin.startsWith("workflow:"))
    return { label: `Workflow ${origin.slice("workflow:".length)}` };
  if (origin === "cron") return { label: "Cron" };
  if (origin.startsWith("bot:")) return { label: `Bot ${origin.slice("bot:".length)}` };
  const hosted = origin.startsWith("step:") || origin.startsWith("cron:");
  if (hosted) {
    const runId = origin.slice(origin.indexOf(":") + 1);
    const task = state.tasks.get(runId);
    const name = task?.taskType === WORKFLOW_STEP_TASK_TYPE ? task.input.command : task?.taskType;
    const label = typeof name === "string" && name.length > 0 ? `Run "${name}"` : `Run ${runId}`;
    return {
      label: origin.startsWith("cron:") ? `Cron · ${label}` : label,
      runId: task || runs.has(runId) ? runId : undefined,
    };
  }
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
  return status === "pending"
    ? "is waiting to start"
    : status === "running"
      ? "is running"
      : (status ?? "has no recorded status");
}

// Keep the subject attached to its outcome wherever a row is shown.
export function entrySummary(entry: TimelineEntry): string {
  const subject =
    entry.kind === "command"
      ? "Command"
      : entry.kind === "event"
        ? "Event"
        : entry.taskType === WORKFLOW_STEP_TASK_TYPE
          ? "Run"
          : "Task";
  return `${subject} "${entry.title}" ${entryOutcome(entry)}`;
}

export function cappedTitle(title: string): string {
  const singleLine = title.replace(/\s+/g, " ").trim();
  return singleLine.length > 100 ? `${singleLine.slice(0, 99)}…` : singleLine;
}

export function entryKind(entry: TimelineEntry): string {
  return entry.kind === "task" ? "Task run" : entry.kind === "command" ? "Command" : "Event";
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
