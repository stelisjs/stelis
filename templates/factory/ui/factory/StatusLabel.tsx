import { cn } from "cn";
import type { Issue } from "../../projections/issues.ts";
import { statusText } from "../../projections/status.ts";
import { STATUS_DOT } from "../../shared/view.ts";

export function StatusLabel({ issue }: { issue: Issue }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      {issue.status !== "merged" && (
        <span
          aria-hidden
          className={cn(
            "size-1.5 shrink-0 rounded-full",
            STATUS_DOT[issue.status],
          )}
        />
      )}
      <span className="truncate first-letter:uppercase">
        {statusText(issue)}
      </span>
    </span>
  );
}
