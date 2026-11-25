import { cn } from "cn";
import type { Issue } from "../../projections/issues.ts";
import { statusText } from "../../projections/status.ts";
import { STATUS_DOT } from "./view.ts";

export function StatusDot({ issue }: { issue: Issue }) {
  if (issue.status === "merged") {
    return null;
  }
  const text = statusText(issue);
  return (
    <span
      role="img"
      aria-label={text}
      title={text}
      className={cn("size-1.5 shrink-0 rounded-full", STATUS_DOT[issue.status])}
    />
  );
}
