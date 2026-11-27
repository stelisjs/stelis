import { IssueNum, StepId } from "../../events/schema.ts";

export interface Route {
  selected?: number;
  stepId?: string;
  session?: boolean;
  draft?: boolean;
}

const DRAFT = "/issue/new";

export function routeOf(path: string): Route {
  if (path === DRAFT) {
    return { draft: true };
  }
  const [, issue, num, page, stepId, session] = path.split("/");
  const selected = IssueNum.safeParse(Number(num));
  if (issue !== "issue" || !selected.success) {
    return {};
  }
  const step = StepId.safeParse(stepId);
  if (page === "step" && step.success) {
    return {
      selected: selected.data,
      stepId: step.data,
      session: session === "session" || undefined,
    };
  }
  return { selected: selected.data };
}

export function pathOf({ selected, stepId, session, draft }: Route): string {
  if (selected === undefined) {
    return draft ? DRAFT : "/";
  }
  if (stepId !== undefined) {
    const step = `/issue/${selected}/step/${encodeURIComponent(stepId)}`;
    return session ? `${step}/session` : step;
  }
  return `/issue/${selected}`;
}
