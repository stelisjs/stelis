import { IssueNum, StepId } from "../../events/schema.ts";

export interface Route {
  selected?: number;
  text?: boolean;
  stepId?: string;
  session?: boolean;
}

export function routeOf(path: string): Route {
  const [, issue, num, page, stepId, session] = path.split("/");
  const selected = IssueNum.safeParse(Number(num));
  if (issue !== "issue" || !selected.success) {
    return {};
  }
  if (page === "text") {
    return { selected: selected.data, text: true };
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

export function pathOf({ selected, text, stepId, session }: Route): string {
  if (selected === undefined) {
    return "/";
  }
  if (text) {
    return `/issue/${selected}/text`;
  }
  if (stepId !== undefined) {
    const step = `/issue/${selected}/step/${encodeURIComponent(stepId)}`;
    return session ? `${step}/session` : step;
  }
  return `/issue/${selected}`;
}
