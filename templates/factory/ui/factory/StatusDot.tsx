import { Tooltip } from "@base-ui/react/tooltip";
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
    <Tooltip.Root>
      <Tooltip.Trigger
        delay={200}
        render={<span />}
        className="-m-1.5 flex shrink-0 p-1.5"
      >
        <span
          role="img"
          aria-label={text}
          className={cn("size-1.5 rounded-full", STATUS_DOT[issue.status])}
        />
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner sideOffset={6} className="z-50">
          <Tooltip.Popup
            role="tooltip"
            className="rounded-md bg-foreground px-2 py-1 text-xs text-background shadow-md"
          >
            {text}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
