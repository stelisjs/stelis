import type { Commit } from "../../events/schema.ts";
import { byCreation, type Issue } from "../../events/projection.ts";

export interface Metrics {
  row: number;
  tick: number;
  lane: number;
}

export const LIST: Metrics = { row: 44, tick: 20, lane: 20 };
export const STRIP: Metrics = { row: 18, tick: 10, lane: 14 };

export type Row =
  | { kind: "issue"; key: string; issue: Issue; lane: number; base: number; planned: boolean }
  | { kind: "commit"; key: string; commit: Commit; issue?: Issue }
  | { kind: "commits"; key: string; commits: Commit[]; issue?: undefined };

export type From = { parent: number } | { base: string };

export function branchFrom(row: Row): From | undefined {
  if (row.kind === "commits") return undefined;
  if (row.kind === "commit") return { base: row.commit.sha };
  const { issue } = row;
  if (issue.status === "merged") return issue.merge?.sha ? { base: issue.merge.sha } : undefined;
  return issue.branch ? { parent: issue.issueNum } : undefined;
}

const holds = (row: Row, sha: string) =>
  row.kind === "commit"
    ? row.key === sha
    : row.kind === "commits" && row.commits.some((commit) => commit.sha === sha);

const anchor = (issue: Issue) => (issue.merge?.sha ? issue.merge.head : issue.base);

function unlisted(issues: readonly Issue[], commits: readonly Commit[]) {
  const shown = new Set(commits.map((commit) => commit.sha));
  return issues.filter((issue) => {
    const at = anchor(issue);
    return !!at && !shown.has(at);
  });
}

const plain = (row: Row | undefined) =>
  row?.kind === "commits" || (row?.kind === "commit" && !row.issue);

function fold(rows: readonly Row[], expanded: ReadonlySet<string>): Row[] {
  const out: Row[] = [];
  let run = 0;
  let open = false;
  for (const row of rows) {
    if (row.kind !== "commit" || row.issue) {
      run = 0;
      out.push(row);
      continue;
    }
    run++;
    if (run === 2) open = expanded.has(row.key);
    const last = out.at(-1);
    if (run === 1 || open) out.push(row);
    else if (last?.kind === "commits") last.commits.push(row.commit);
    else out.push({ kind: "commits", key: row.key, commits: [row.commit] });
  }
  return out;
}

export function foldKey(rows: readonly Row[], row: Row): string | undefined {
  if (row.kind === "commits") return row.key;
  if (!plain(row)) return undefined;
  let head = rows.indexOf(row);
  while (head > 0 && plain(rows[head - 1])) head--;
  const next = rows[head + 1];
  return next && plain(next) ? next.key : undefined;
}

const issueRow = (issue: Issue): Row => ({
  kind: "issue",
  key: `#${issue.issueNum}`,
  issue,
  lane: 0,
  base: 0,
  planned: issue.status === "new",
});

function descendants(issues: readonly Issue[], issue: Issue): Issue[] {
  return issues
    .filter((child) => child.parent === issue.issueNum)
    .flatMap((child) => [...descendants(issues, child), child]);
}

export function graphRows(
  issues: Readonly<Record<number, Issue>>,
  commits: readonly Commit[],
  expanded: ReadonlySet<string> = new Set(),
): Row[] {
  const list = Object.values(issues).sort(byCreation);
  const roots = list.filter((issue) => !issue.parent);
  const rows: Row[] = [];
  const push = (...list: Issue[]) => rows.push(...list.map(issueRow));
  const open = (issue: Issue) => push(...descendants(list, issue), issue);
  for (const issue of roots.toReversed()) if (!issue.base) open(issue);
  for (const commit of commits) {
    const linked = roots.filter((issue) => anchor(issue) === commit.sha);
    const landed = linked.find((issue) => issue.merge?.sha);
    for (const issue of linked) if (issue !== landed) open(issue);
    if (landed) push(...descendants(list, landed));
    rows.push({ kind: "commit", key: commit.sha, commit, issue: landed });
  }
  for (const issue of unlisted(roots, commits)) open(issue);
  const listed = fold(rows, expanded);
  assignBases(listed);
  assignLanes(listed, issues);
  return listed;
}

function assignBases(rows: readonly Row[]) {
  rows.forEach((row, index) => {
    if (row.kind !== "issue") return;
    const { parent, base } = row.issue;
    const joins = rows.findIndex((candidate, at) => {
      if (at <= index) return false;
      if (parent) return candidate.issue?.issueNum === parent;
      return candidate.kind !== "issue" && (!base || holds(candidate, base));
    });
    row.base = joins >= 0 ? joins : rows.length;
  });
}

function assignLanes(rows: readonly Row[], issues: Readonly<Record<number, Issue>>) {
  const depth = (issue: Issue): number => {
    const parent = issue.parent ? issues[issue.parent] : undefined;
    return parent ? depth(parent) + 1 : 0;
  };
  const rails: { lane: number; from: number; to: number; planned: boolean }[] = [];
  const placed = rows.flatMap((row, index) => (row.kind === "issue" ? [{ row, index }] : []));
  placed.sort((a, b) => depth(a.row.issue) - depth(b.row.issue));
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

export function joinLane(rows: readonly Row[], row: Row & { kind: "issue" }): number {
  const joins = rows[row.base];
  return joins?.kind === "issue" ? joins.lane : 0;
}

export function laneCount(rows: readonly Row[]): number {
  return Math.max(1, ...rows.map((row) => (row.kind === "issue" ? row.lane + 1 : 1)));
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
