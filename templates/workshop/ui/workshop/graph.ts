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

export function graphRows(
  state: Tasks,
  commits: readonly Commit[],
  expanded: ReadonlySet<string> = new Set(),
): Row[] {
  const tasks = Object.values(state.tasks).sort(byCreation);
  const rows: Row[] = [];
  const push = (task: Task, planned: boolean) =>
    rows.push({
      kind: "task",
      key: task.taskId,
      task,
      lane: 0,
      base: 0,
      planned,
    });
  for (const task of tasks.toReversed()) if (!task.base) push(task, true);
  for (const commit of commits) {
    const linked = tasks.filter((task) => anchor(task) === commit.sha);
    const landed = linked.find((task) => task.commit?.merged);
    for (const task of linked) if (task !== landed) push(task, false);
    if (landed || expanded.has(commit.sha)) {
      rows.push({ kind: "commit", key: commit.sha, commit, task: landed });
    } else {
      fold(rows, commit);
    }
  }
  for (const task of unlisted(tasks, commits)) push(task, false);
  assignBases(rows);
  assignLanes(rows);
  return rows;
}

function assignBases(rows: readonly Row[]) {
  rows.forEach((row, index) => {
    if (row.kind !== "task") return;
    const joins = rows.findIndex(
      (candidate, at) =>
        at > index &&
        candidate.kind !== "task" &&
        (!row.task.base || holds(candidate, row.task.base)),
    );
    row.base = joins >= 0 ? joins : rows.length;
  });
}

function assignLanes(rows: readonly Row[]) {
  const rails: { lane: number; to: number; planned: boolean }[] = [];
  rows.forEach((row, index) => {
    if (row.kind !== "task") return;
    const active = rails.filter((rail) => rail.to >= index);
    const queue = row.planned ? active.find((rail) => rail.planned) : undefined;
    const taken = new Set(active.map((rail) => rail.lane));
    let lane = 1;
    while (taken.has(lane)) lane++;
    row.lane = queue?.lane ?? lane;
    rails.push({ lane: row.lane, to: row.base, planned: row.planned });
  });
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
