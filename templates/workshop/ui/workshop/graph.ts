import type { Commit } from "../../events/schema.ts";
import { byCreation, type Task, type Tasks } from "../../events/projection.ts";

export interface Metrics {
  row: number;
  tick: number;
  lane: number;
}

export const LIST: Metrics = { row: 44, tick: 16, lane: 20 };
export const STRIP: Metrics = { row: 18, tick: 10, lane: 14 };

export type Row =
  | { kind: "task"; key: string; task: Task; lane: number; base: number; planned: boolean }
  | { kind: "commit"; key: string; commit: Commit; task?: Task }
  | { kind: "commits"; key: string; commits: Commit[]; task?: undefined };

export type From = { parent: string } | { base: string };

export function branchFrom(row: Row): From | undefined {
  if (row.kind === "commits") return undefined;
  if (row.kind === "commit") return { base: row.commit.sha };
  const { task } = row;
  if (task.status === "merged")
    return task.commit?.merged ? { base: task.commit.merged } : undefined;
  return task.branch ? { parent: task.taskId } : undefined;
}

const holds = (row: Row, sha: string) =>
  row.kind === "commit"
    ? row.key === sha
    : row.kind === "commits" && row.commits.some((commit) => commit.sha === sha);

const anchor = (task: Task) => (task.commit?.merged ? task.commit.sha : task.base);

function unlisted(tasks: readonly Task[], commits: readonly Commit[]) {
  const shown = new Set(commits.map((commit) => commit.sha));
  return tasks.filter((task) => {
    const at = anchor(task);
    return !!at && !shown.has(at);
  });
}

function fold(rows: Row[], commit: Commit) {
  const last = rows.at(-1);
  if (last?.kind === "commits") last.commits.push(commit);
  else rows.push({ kind: "commits", key: commit.sha, commits: [commit] });
}

const taskRow = (task: Task): Row => ({
  kind: "task",
  key: task.taskId,
  task,
  lane: 0,
  base: 0,
  planned: task.status === "new",
});

function descendants(tasks: readonly Task[], task: Task): Task[] {
  return tasks
    .filter((child) => child.parent === task.taskId)
    .flatMap((child) => [...descendants(tasks, child), child]);
}

function listCommit(
  rows: Row[],
  commit: Commit,
  landed: Task | undefined,
  expanded: ReadonlySet<string>,
) {
  if (landed || expanded.has(commit.sha)) {
    rows.push({ kind: "commit", key: commit.sha, commit, task: landed });
  } else {
    fold(rows, commit);
  }
}

export function graphRows(
  state: Tasks,
  commits: readonly Commit[],
  expanded: ReadonlySet<string> = new Set(),
): Row[] {
  const tasks = Object.values(state.tasks).sort(byCreation);
  const roots = tasks.filter((task) => !task.parent);
  const rows: Row[] = [];
  const push = (...list: Task[]) => rows.push(...list.map(taskRow));
  const open = (task: Task) => push(...descendants(tasks, task), task);
  for (const task of roots.toReversed()) if (!task.base) open(task);
  for (const commit of commits) {
    const linked = roots.filter((task) => anchor(task) === commit.sha);
    const landed = linked.find((task) => task.commit?.merged);
    for (const task of linked) if (task !== landed) open(task);
    if (landed) push(...descendants(tasks, landed));
    listCommit(rows, commit, landed, expanded);
  }
  for (const task of unlisted(roots, commits)) open(task);
  assignBases(rows);
  assignLanes(rows, state);
  return rows;
}

function assignBases(rows: readonly Row[]) {
  rows.forEach((row, index) => {
    if (row.kind !== "task") return;
    const { parent, base } = row.task;
    const joins = rows.findIndex((candidate, at) => {
      if (at <= index) return false;
      if (parent) return candidate.task?.taskId === parent;
      return candidate.kind !== "task" && (!base || holds(candidate, base));
    });
    row.base = joins >= 0 ? joins : rows.length;
  });
}

function assignLanes(rows: readonly Row[], state: Tasks) {
  const depth = (task: Task): number => {
    const parent = task.parent ? state.tasks[task.parent] : undefined;
    return parent ? depth(parent) + 1 : 0;
  };
  const rails: { lane: number; from: number; to: number; planned: boolean }[] = [];
  const placed = rows.flatMap((row, index) => (row.kind === "task" ? [{ row, index }] : []));
  placed.sort((a, b) => depth(a.row.task) - depth(b.row.task));
  for (const { row, index } of placed) {
    const active = rails.filter((rail) => rail.from <= row.base && rail.to >= index);
    const queue = row.planned
      ? active.find((rail) => rail.planned && rail.to === row.base)
      : undefined;
    const taken = new Set(active.map((rail) => rail.lane));
    let lane = joinLane(rows, row) + 1;
    while (taken.has(lane)) lane++;
    row.lane = queue?.lane ?? lane;
    rails.push({ lane: row.lane, from: index, to: row.base, planned: row.planned });
  }
}

export function joinLane(rows: readonly Row[], row: Row & { kind: "task" }): number {
  const joins = rows[row.base];
  return joins?.kind === "task" ? joins.lane : 0;
}

export function laneCount(rows: readonly Row[]): number {
  return Math.max(1, ...rows.map((row) => (row.kind === "task" ? row.lane + 1 : 1)));
}

export const rowHeight = (m: Metrics, row: Row) => (row.kind === "commits" ? m.tick : m.row);

export function layout(m: Metrics, rows: readonly Row[]): { centers: number[]; height: number } {
  let height = 0;
  const centers = rows.map((row) => {
    const center = height + rowHeight(m, row) / 2;
    height += rowHeight(m, row);
    return center;
  });
  return { centers, height };
}
