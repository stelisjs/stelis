import { cn } from "cn";
import { useShallow } from "stelisjs/react";
import { Badge } from "./components/ui/badge.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "./components/ui/tooltip.tsx";
import { grouped, layout, listed, type Group, type Metrics } from "./graph.ts";
import type { Issue } from "../../projections/issuesProjection.ts";
import { useCommands, useStore } from "./store.ts";
import { tone, statusLabel, type Tone } from "./view.ts";

const x = (m: Metrics) => m.width / 2;

export type Shade = Tone | "skipped" | "waiting";

export const DOT: Record<Shade, string> = {
  skipped: "bg-border",
  planned: "border border-border bg-card",
  waiting: "bg-progress",
  active: "bg-progress animate-blink motion-reduce:animate-none",
  done: "bg-done",
  merged: "bg-border",
  failed: "bg-destructive",
};

function shadeOf(issue: Issue): Shade {
  const shade = tone(issue);
  return shade === "planned" && issue.status !== "new" ? "waiting" : shade;
}

function Dot({
  issue,
  center,
  metrics,
  onSelect,
  onHover,
}: {
  issue: Issue;
  center: number;
  metrics: Metrics;
  onSelect: (issue: Issue) => void;
  onHover: (issueNum?: number) => void;
}) {
  const label = issue.title || "New issue";
  return (
    <Tooltip>
      <TooltipTrigger
        aria-label={label}
        className={cn(
          "pointer-events-auto absolute size-1.5 -translate-x-1/2 -translate-y-1/2 cursor-pointer rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring",
          DOT[shadeOf(issue)],
        )}
        style={{ left: x(metrics), top: center }}
        onClick={() => onSelect(issue)}
        onPointerEnter={() => onHover(issue.issueNum)}
        onPointerLeave={() => onHover(undefined)}
      />
      <TooltipContent side="right" className="flex-wrap">
        <span>{label}</span>
        <Badge variant="outline" className="border-background/30 text-background">
          {statusLabel(issue)}
        </Badge>
        {issue.branch && <code className="font-mono">{issue.branch}</code>}
      </TooltipContent>
    </Tooltip>
  );
}

export function Graph({
  issues,
  metrics,
  left,
  onSelect,
  onHover,
  className,
}: {
  issues: readonly Issue[];
  metrics: Metrics;
  left: number;
  onSelect: (issue: Issue) => void;
  onHover: (issueNum?: number) => void;
  className?: string;
}) {
  const { centers, height } = layout(metrics, issues);
  return (
    <div
      className={cn("pointer-events-none relative shrink-0", className)}
      style={{ left, width: metrics.width, height }}
    >
      {issues.map((issue, at) => (
        <Dot
          key={issue.issueNum}
          issue={issue}
          center={centers[at] ?? 0}
          metrics={metrics}
          onSelect={onSelect}
          onHover={onHover}
        />
      ))}
    </div>
  );
}

export function useGraph() {
  const { issues, sidebar } = useStore(
    useShallow((state) => ({ issues: state.issues, sidebar: state.sidebar })),
  );
  const { SelectIssue } = useCommands();
  const sections: { group?: Group; issues: Issue[] }[] = sidebar.grouped
    ? grouped(issues).filter((section) => section.issues.length > 0)
    : [{ issues: listed(issues) }];
  const open = (issue: Issue) => SelectIssue({ issueNum: issue.issueNum });
  return { sections, open };
}
