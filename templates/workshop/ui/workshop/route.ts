import { IssueNum, Step } from "../../events/schema.ts";

export interface Route {
  selected?: number;
  step?: Step;
}

export function routeOf(path: string): Route {
  const [, issue, num, step] = path.split("/");
  const selected = IssueNum.safeParse(Number(num));
  if (issue !== "issue" || !selected.success) return {};
  const pinned = Step.safeParse(step);
  return { selected: selected.data, step: pinned.success ? pinned.data : undefined };
}

export function pathOf({ selected, step }: Route): string {
  if (selected === undefined) return "/";
  return step ? `/issue/${selected}/${step}` : `/issue/${selected}`;
}
