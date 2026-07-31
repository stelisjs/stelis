// What the issues UI knows, as a pure fold over the log — replayed on mount and,
// in development, run twice per event, so it may not touch anything outside its
// arguments.
//
// Everything is keyed by the story's correlation: an `IssueReady` is a root event,
// so its own id is the correlation every task and event descending from it
// carries. That is the join between an issue and the work being done on it.
//
// Types come from `event-orchid/react` rather than from this project's
// `events/events.ts`: that module reaches through `event-orchid`, whose barrel
// pulls in the event store, and none of that belongs in a browser bundle.
import type { z } from "zod";
import {
  ASK_TASK_TYPE,
  CodeCheckpointed,
  foldTask,
  isTerminal,
  type Envelope,
  type TaskMap,
  type TaskState,
} from "event-orchid/react";

export type CheckpointEvent = Envelope<z.infer<typeof CodeCheckpointed.schema>>;

export interface Issue {
  // The `IssueReady` event's id — and so the correlation of the whole story.
  id: string;
  owner: string;
  repo: string;
  number: number;
  title: string;
}

export interface IssuesState {
  issues: readonly Issue[];
  tasks: TaskMap;
  // taskId → its checkpoints, in the order they were taken.
  checkpoints: ReadonlyMap<string, readonly CheckpointEvent[]>;
  // Issue id → the event `finishBranch` announced when it reached a final state.
  outcomes: ReadonlyMap<string, Envelope>;
}

export const emptyIssues: IssuesState = {
  issues: [],
  tasks: new Map(),
  checkpoints: new Map(),
  outcomes: new Map(),
};

const FINAL_EVENTS = ["ReadyForReview", "PipelineFailed"];

export function foldIssues(state: IssuesState, event: Envelope): IssuesState {
  const next: IssuesState = { ...state, tasks: foldTask(state.tasks, event) };

  if (event.type === "IssueReady") {
    const issue = event.payload as Omit<Issue, "id">;
    return { ...next, issues: [...state.issues, { id: event.id, ...issue }] };
  }
  if (CodeCheckpointed.is(event)) {
    return { ...next, checkpoints: added(state.checkpoints, event.payload.taskId, event) };
  }
  if (FINAL_EVENTS.includes(event.type)) {
    return { ...next, outcomes: new Map(state.outcomes).set(event.correlationId, event) };
  }
  return next;
}

function added<T>(
  index: ReadonlyMap<string, readonly T[]>,
  key: string,
  value: T,
): ReadonlyMap<string, readonly T[]> {
  return new Map(index).set(key, [...(index.get(key) ?? []), value]);
}

// The work done on one issue, in dispatch order — which is the order a claim would
// take it in. Asks are left out: a question is rendered against the issue, not as
// another row of work.
export function workOn(state: IssuesState, issueId: string): TaskState[] {
  return [...state.tasks.values()]
    .filter((task) => task.correlationId === issueId && task.taskType !== ASK_TASK_TYPE)
    .sort((a, b) => a.dispatchPosition - b.dispatchPosition);
}

// A pending ask, with the questions it carries. Open questions are just pending
// asks — a task type like any other, so the task events that drive the board also
// drive the question list.
export interface Ask {
  taskId: string;
  questions: Record<string, string>;
}

// The questions raised on this issue that are still waiting on a human.
export function openAsks(state: IssuesState, issueId: string): Ask[] {
  return [...state.tasks.values()]
    .filter(
      (task) =>
        task.taskType === ASK_TASK_TYPE &&
        task.correlationId === issueId &&
        !isTerminal(task.status),
    )
    .sort((a, b) => a.dispatchPosition - b.dispatchPosition)
    .map((task) => ({
      taskId: task.taskId,
      questions: (task.input.questions ?? {}) as Record<string, string>,
    }));
}

// A file a task changed, as the two refs a diff needs. Later checkpoints win, so
// a file touched at claim and again at completion is listed once, with the newest
// pair of refs.
export interface ChangedFile {
  path: string;
  before?: string;
  after?: string;
}

export function changedFiles(state: IssuesState, taskId: string): ChangedFile[] {
  const byPath = new Map<string, ChangedFile>();
  for (const checkpoint of state.checkpoints.get(taskId) ?? []) {
    for (const file of checkpoint.payload.files) {
      if (file.skipped !== undefined) continue;
      const seen = byPath.get(file.path);
      byPath.set(file.path, {
        path: file.path,
        before: file.before ?? seen?.before,
        after: file.after ?? seen?.after,
      });
    }
  }
  return [...byPath.values()];
}
