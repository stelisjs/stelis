import type { Commit } from "../../events/schema.ts";
import { byCreation, type Issue } from "../../events/projection.ts";

export interface Metrics {
  row: number;
  tick: number;
  lane: number;
}

export const LIST: Metrics = { row: 44, tick: 20, lane: 20 };

export type Row =
  | { kind: "issue"; key: string; issue: Issue; lane: number; base: number; planned: boolean }
  | { kind: "commit"; key: string; commit: Commit; issue?: Issue }
  | { kind: "commits"; key: string; commits: Commit[]; issue?: undefined };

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

const FOLD_OVER = 3;

type CommitRow = Extract<Row, { kind: "commit" }>;

function foldRun(run: readonly CommitRow[], expanded: ReadonlySet<string>): Row[] {
  const [first, second] = run;
  if (!first || !second || run.length <= FOLD_OVER || expanded.has(second.key)) return [...run];
  return [
    first,
    { kind: "commits", key: second.key, commits: run.slice(1).map((row) => row.commit) },
  ];
}

function fold(rows: readonly Row[], expanded: ReadonlySet<string>): Row[] {
  const out: Row[] = [];
  let run: CommitRow[] = [];
  const flush = () => {
    out.push(...foldRun(run, expanded));
    run = [];
  };
  for (const row of rows) {
    if (row.kind === "commit" && !row.issue) {
      run.push(row);
    } else {
      flush();
      out.push(row);
    }
  }
  flush();
  return out;
}

export function foldKey(rows: readonly Row[], row: Row): string | undefined {
  if (row.kind === "commits") return row.key;
  if (!plain(row)) return undefined;
  let head = rows.indexOf(row);
  while (head > 0 && plain(rows[head - 1])) head--;
  let size = 0;
  for (let at = head; plain(rows[at]); at++) {
    const entry = rows[at]!;
    size += entry.kind === "commits" ? entry.commits.length : 1;
  }
  return size > FOLD_OVER ? rows[head + 1]?.key : undefined;
}

const issueRow = (issue: Issue): Row => ({
  kind: "issue",
  key: `#${issue.issueNum}`,
  issue,
  lane: 0,
  base: 0,
  planned: issue.status === "new",
});

function timeline(issues: Readonly<Record<number, Issue>>, commits: readonly Commit[]): Row[] {
  const list = Object.values(issues).sort(byCreation);
  const rows: Row[] = [];
  const open = (issue: Issue) => rows.push(issueRow(issue));
  for (const issue of list.toReversed()) if (!issue.base) open(issue);
  for (const commit of commits) {
    const linked = list.filter((issue) => anchor(issue) === commit.sha);
    const landed = linked.find((issue) => issue.merge?.sha);
    for (const issue of linked) if (issue !== landed) open(issue);
    rows.push({ kind: "commit", key: commit.sha, commit, issue: landed });
  }
  for (const issue of unlisted(list, commits)) open(issue);
  return rows;
}

export interface RowOptions {
  expanded?: ReadonlySet<string>;
  commits?: boolean;
}

function settle(rows: readonly Row[], { expanded = new Set(), commits = true }: RowOptions) {
  const listed = commits ? fold(rows, expanded) : rows.filter((row) => row.issue);
  assignBases(listed);
  assignLanes(listed);
  return listed;
}

export function graphRows(
  issues: Readonly<Record<number, Issue>>,
  commits: readonly Commit[],
  options: RowOptions = {},
): Row[] {
  return settle(timeline(issues, commits), options);
}

export type Group = "todo" | "progress" | "done";

export const GROUPS: Record<Group, string> = {
  todo: "Todo",
  progress: "In progress",
  done: "Done",
};

function groupOf({ issue }: Row): Group {
  if (!issue || issue.status === "merged") return "done";
  return issue.status === "new" ? "todo" : "progress";
}

export function groupedRows(
  issues: Readonly<Record<number, Issue>>,
  commits: readonly Commit[],
  options: RowOptions = {},
): { group: Group; rows: Row[] }[] {
  const rows = timeline(issues, commits);
  return (Object.keys(GROUPS) as Group[]).map((group) => ({
    group,
    rows: settle(
      rows.filter((row) => groupOf(row) === group),
      options,
    ),
  }));
}

function assignBases(rows: readonly Row[]) {
  rows.forEach((row, index) => {
    if (row.kind === "issue") row.base = index;
  });
}

function assignLanes(rows: readonly Row[]) {
  const rails: { lane: number; from: number; to: number; planned: boolean }[] = [];
  rows.forEach((row, index) => {
    if (row.kind !== "issue") return;
    const active = rails.filter((rail) => rail.from <= row.base && rail.to >= index);
    const queue = row.planned
      ? active.find((rail) => rail.planned && rail.to === row.base)
      : undefined;
    const taken = new Set(active.map((rail) => rail.lane));
    let lane = 1;
    while (taken.has(lane)) lane++;
    row.lane = queue?.lane ?? lane;
    rails.push({ lane: row.lane, from: index, to: row.base, planned: row.planned });
  });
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
