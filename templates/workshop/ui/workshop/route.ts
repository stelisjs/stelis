import { IssueNum, SessionNum, Step, type IssueLocation } from "../../events/schema.ts";

export type Route = Partial<Omit<IssueLocation, "issueNum">> & { selected?: number };

export function routeOf(path: string): Route {
  const [, issue, num, step, session] = path.split("/");
  const selected = IssueNum.safeParse(Number(num));
  if (issue !== "issue" || !selected.success) return {};
  if (step === "session") {
    const sessionNum = SessionNum.safeParse(Number(session));
    return sessionNum.success
      ? { selected: selected.data, sessionNum: sessionNum.data }
      : { selected: selected.data };
  }
  const pinned = Step.safeParse(step);
  return { selected: selected.data, step: pinned.success ? pinned.data : undefined };
}

export function pathOf({ selected, step, sessionNum }: Route): string {
  if (selected === undefined) return "/";
  if (sessionNum !== undefined) return `/issue/${selected}/session/${sessionNum}`;
  return step ? `/issue/${selected}/${step}` : `/issue/${selected}`;
}
