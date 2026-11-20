import { closedReason, type IssueCard } from "../../projections/issueProjection.ts";

export function listed(issues: Readonly<Record<number, IssueCard>>): IssueCard[] {
  return Object.values(issues).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export type Group = "todo" | "progress" | "done";

export const GROUPS: Record<Group, string> = {
  todo: "Todo",
  progress: "In progress",
  done: "Done",
};

function groupOf(issue: IssueCard): Group {
  if (closedReason(issue)) {
    return "done";
  }
  return issue.status === "new" ? "todo" : "progress";
}

export function grouped(
  issues: Readonly<Record<number, IssueCard>>,
): { group: Group; issues: IssueCard[] }[] {
  const list = listed(issues);
  return (Object.keys(GROUPS) as Group[]).map((group) => {
    const members = list.filter((issue) => groupOf(issue) === group);
    if (group === "done") {
      members.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
    }
    return { group, issues: members };
  });
}

export const open = (issue: IssueCard) => !closedReason(issue);

export const ROW = { card: 56, line: 36 };

export const rowHeight = (issue: IssueCard) => (open(issue) ? ROW.card : ROW.line);

export function layout(issues: readonly IssueCard[]): { centers: number[]; height: number } {
  let height = 0;
  const centers = issues.map((issue) => {
    const center = height + rowHeight(issue) / 2;
    height += rowHeight(issue);
    return center;
  });
  return { centers, height };
}
