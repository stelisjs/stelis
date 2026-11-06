import type { Commit } from "../../events/schema.ts";
import { byCreation, type Task, type Tasks } from "../../events/projection.ts";

export interface Metrics {
  row: number;
  lane: number;
}

export const LIST: Metrics = { row: 44, lane: 20 };
export const STRIP: Metrics = { row: 18, lane: 14 };

export type Row =
  | { kind: "task"; key: string; task: Task; lane: number; base: number; planned: boolean }
  | { kind: "commit"; key: string; commit: Commit; task?: Task };

export function graphRows(state: Tasks, commits: readonly Commit[]): Row[] {
  const tasks = Object.values(state.tasks).sort(byCreation);
  const lanes = new Map(tasks.map((task, index) => [task.taskId, index + 1]));
  const shown = new Set(commits.map((commit) => commit.sha));
  const rows: Row[] = [];
  const push = (task: Task, planned: boolean) =>
    rows.push({
      kind: "task",
      key: task.taskId,
      task,
      lane: lanes.get(task.taskId)!,
      base: 0,
      planned,
    });
  const anchor = (task: Task) => (task.commit?.merged ? task.commit.sha : task.base);
  for (const task of tasks) if (!task.base) push(task, true);
  for (const commit of commits) {
    const linked = tasks.filter((task) => anchor(task) === commit.sha);
    const landed = linked.find((task) => task.commit?.merged);
    for (const task of linked) if (task !== landed) push(task, false);
    rows.push({ kind: "commit", key: commit.sha, commit, task: landed });
  }
  for (const task of tasks) {
    const at = anchor(task);
    if (at && !shown.has(at)) push(task, false);
  }
  rows.forEach((row, index) => {
    if (row.kind !== "task") return;
    const joins = rows.findIndex(
      (candidate, at) =>
        at > index &&
        candidate.kind === "commit" &&
        (!row.task.base || candidate.key === row.task.base),
    );
    row.base = joins >= 0 ? joins : rows.length;
  });
  return rows;
}

export function laneCount(rows: readonly Row[]): number {
  return Math.max(1, ...rows.map((row) => (row.kind === "task" ? row.lane + 1 : 1)));
}
