import {
  IssueNum,
  Page,
  StageName,
  StepId,
  type IssueLocation,
} from "../../events/schema.ts";

export type Route = Partial<Omit<IssueLocation, "issueNum">> & {
  selected?: number;
};

export function routeOf(path: string): Route {
  const [, issue, num, page, detail] = path.split("/");
  const selected = IssueNum.safeParse(Number(num));
  if (issue !== "issue" || !selected.success) {
    return {};
  }
  if (page === "session") {
    const stepId = StepId.safeParse(detail);
    return stepId.success
      ? { selected: selected.data, stepId: stepId.data }
      : { selected: selected.data };
  }
  if (page === "stage") {
    const stage = StageName.safeParse(detail);
    return stage.success
      ? { selected: selected.data, page, stage: stage.data }
      : { selected: selected.data };
  }
  const pinned = Page.safeParse(page);
  return {
    selected: selected.data,
    page: pinned.success ? pinned.data : undefined,
  };
}

export function pathOf({ selected, page, stage, stepId }: Route): string {
  if (selected === undefined) {
    return "/";
  }
  if (stepId !== undefined) {
    return `/issue/${selected}/session/${stepId}`;
  }
  if (page === "stage" && stage !== undefined) {
    return `/issue/${selected}/stage/${stage}`;
  }
  return page ? `/issue/${selected}/${page}` : `/issue/${selected}`;
}
