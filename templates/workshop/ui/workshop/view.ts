import {
  closedReason,
  type IssueCard,
} from "../../projections/issueProjection.ts";
import {
  atStep,
  awaitedApproval,
  labelOf,
  progress,
} from "../../projections/issuesSelectors.ts";

export type Tone = "planned" | "active" | "done" | "closed" | "failed";

export type Shade = Tone | "skipped" | "waiting";

export const DOT: Record<Shade, string> = {
  skipped: "bg-border",
  planned: "border border-border bg-card",
  waiting: "bg-progress",
  active: "bg-progress animate-blink motion-reduce:animate-none",
  done: "bg-done",
  closed: "bg-border",
  failed: "bg-destructive",
};

export function tone(issue: IssueCard): Tone {
  if (issue.status === "new") {
    return "planned";
  }
  if (closedReason(issue)) {
    return "closed";
  }
  if (issue.merge?.running) {
    return "active";
  }
  switch (progress(issue)) {
    case "running":
      return "active";
    case "failed":
      return "failed";
    case "waiting":
      return "planned";
    case "done":
      return "done";
  }
}

const named = (name: string) => labelOf(name).toLowerCase();

export function statusLabel(issue: IssueCard): string {
  if (issue.status === "new") {
    return "new";
  }
  if (closedReason(issue)) {
    return issue.status;
  }
  if (issue.merge?.running) {
    return "merging";
  }
  const status = progress(issue);
  const stage = named(atStep(issue)?.step ?? "");
  if (status === "running") {
    return `running ${stage}`;
  }
  if (status === "failed") {
    return `${stage} failed`;
  }
  if (awaitedApproval(issue) !== undefined) {
    return "waiting for your review";
  }
  if (status === "done") {
    return "done";
  }
  return issue.next === undefined
    ? "waiting for a session"
    : `waiting for ${named(issue.next)}`;
}

export const vscodeUrl = (path: string) =>
  `vscode://file${path.split("/").map(encodeURIComponent).join("/")}`;
