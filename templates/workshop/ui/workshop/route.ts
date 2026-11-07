import { IssueNum, SessionNum, StageName, Step, type IssueLocation } from "../../events/schema.ts";

export type Route = Partial<Omit<IssueLocation, "issueNum">> & { selected?: number };

export function routeOf(path: string): Route {
  const [, issue, num, step, session, stage] = path.split("/");
  const selected = IssueNum.safeParse(Number(num));
  if (issue !== "issue" || !selected.success) return {};
  if (step === "session") {
    const sessionNum = SessionNum.safeParse(Number(session));
    const picked = StageName.safeParse(stage);
    return sessionNum.success
      ? {
          selected: selected.data,
          sessionNum: sessionNum.data,
          stage: picked.success ? picked.data : undefined,
        }
      : { selected: selected.data };
  }
  const pinned = Step.safeParse(step);
  return { selected: selected.data, step: pinned.success ? pinned.data : undefined };
}

export function pathOf({ selected, step, sessionNum, stage }: Route): string {
  if (selected === undefined) return "/";
  if (sessionNum !== undefined)
    return [`/issue/${selected}/session/${sessionNum}`, stage].filter(Boolean).join("/");
  return step ? `/issue/${selected}/${step}` : `/issue/${selected}`;
}
