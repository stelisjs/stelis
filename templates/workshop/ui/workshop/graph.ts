import type { Issue } from "../../projections/issuesProjection.ts";

export interface Metrics {
  card: number;
  line: number;
  width: number;
}

export const LIST: Metrics = { card: 56, line: 36, width: 20 };

export function listed(issues: Readonly<Record<number, Issue>>): Issue[] {
  return Object.values(issues).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export type Group = "todo" | "progress" | "done";

export const GROUPS: Record<Group, string> = {
  todo: "Todo",
  progress: "In progress",
  done: "Done",
};

function groupOf(issue: Issue): Group {
  if (issue.status === "merged") {
    return "done";
  }
  return issue.status === "new" ? "todo" : "progress";
}

export function grouped(
  issues: Readonly<Record<number, Issue>>,
): { group: Group; issues: Issue[] }[] {
  const list = listed(issues);
  return (Object.keys(GROUPS) as Group[]).map((group) => ({
    group,
    issues: list.filter((issue) => groupOf(issue) === group),
  }));
}

export const open = (issue: Issue) => issue.status !== "merged";

export const rowHeight = (m: Metrics, issue: Issue) => (open(issue) ? m.card : m.line);

export function layout(
  m: Metrics,
  issues: readonly Issue[],
): { centers: number[]; height: number } {
  let height = 0;
  const centers = issues.map((issue) => {
    const center = height + rowHeight(m, issue) / 2;
    height += rowHeight(m, issue);
    return center;
  });
  return { centers, height };
}
