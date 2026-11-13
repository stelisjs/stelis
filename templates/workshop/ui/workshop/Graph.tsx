import { cn } from "cn";
import { useState } from "react";
import { useShallow } from "stelisjs/react";
import { Badge } from "./components/ui/badge.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "./components/ui/tooltip.tsx";
import {
  foldKey,
  graphRows,
  groupedRows,
  layout,
  type Group,
  type Metrics,
  type Row,
} from "./graph.ts";
import type { Issue } from "../../projections/issuesProjection.ts";
import { useCommands, useStore } from "./store.ts";
import { moreCommits, tone, statusLabel, type Tone } from "./view.ts";

const x = (m: Metrics) => m.width / 2;

export type Shade = Tone | "commit" | "waiting";

export const DOT: Record<Shade, string> = {
  commit: "bg-border",
  planned: "border border-border bg-card",
  waiting: "bg-progress",
  active: "bg-progress animate-blink motion-reduce:animate-none",
  done: "bg-done",
  merged: "bg-border",
  failed: "bg-destructive",
};

const started = (issue: Issue): Shade => {
  const shade = tone(issue);
  return shade === "planned" ? "waiting" : shade;
};

const shadeOf = (row: Row): Shade =>
  row.kind === "issue"
    ? row.planned
      ? "planned"
      : started(row.issue)
    : row.issue
      ? tone(row.issue)
      : "commit";

function Dot({
  row,
  center,
  metrics,
  onSelect,
  onHover,
}: {
  row: Row;
  center: number;
  metrics: Metrics;
  onSelect: (row: Row) => void;
  onHover: (key?: string) => void;
}) {
  const { issue } = row;
  const commits = row.kind === "commits" ? row.commits : row.kind === "commit" ? [row.commit] : [];
  const commit = commits.length === 1 ? commits[0] : undefined;
  const shade = shadeOf(row);
  const label = issue
    ? issue.title || "New issue"
    : (commit?.subject ?? moreCommits(commits.length));
  return (
    <Tooltip>
      <TooltipTrigger
        aria-label={label}
        className={cn(
          "pointer-events-auto absolute size-1.5 -translate-x-1/2 -translate-y-1/2 cursor-pointer rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring",
          DOT[shade],
        )}
        style={{ left: x(metrics), top: center }}
        onClick={() => onSelect(row)}
        onPointerEnter={() => onHover(row.key)}
        onPointerLeave={() => onHover(undefined)}
      />
      <TooltipContent side="right" className="flex-wrap">
        {commit && <code className="font-mono">{commit.sha.slice(0, 7)}</code>}
        {issue ? (
          <>
            <span>{label}</span>
            <Badge variant="outline" className="border-background/30 text-background">
              {statusLabel(issue)}
            </Badge>
            {issue.branch && <code className="font-mono">{issue.branch}</code>}
          </>
        ) : (
          <span>{label}</span>
        )}
        {commit && <span className="text-background/70">{commit.at.slice(0, 10)}</span>}
      </TooltipContent>
    </Tooltip>
  );
}

export function Graph({
  rows,
  metrics,
  left,
  onSelect,
  onHover,
  className,
}: {
  rows: readonly Row[];
  metrics: Metrics;
  left: number;
  onSelect: (row: Row) => void;
  onHover: (key?: string) => void;
  className?: string;
}) {
  const { centers, height } = layout(metrics, rows);
  return (
    <div
      className={cn("pointer-events-none relative shrink-0", className)}
      style={{ left, width: metrics.width, height }}
    >
      {rows.map((row, at) => (
        <Dot
          key={row.key}
          row={row}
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
  const { issues, repository, sidebar } = useStore(
    useShallow((state) => ({
      issues: state.issues,
      repository: state.repository,
      sidebar: state.sidebar,
    })),
  );
  const { SelectIssue } = useCommands();
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const commits = repository?.commits ?? [];
  const options = { expanded, commits: sidebar.commits };
  const sections: { group?: Group; rows: Row[] }[] = sidebar.grouped
    ? groupedRows(issues, commits, options).filter(({ rows }) => rows.length > 0)
    : [{ rows: graphRows(issues, commits, options) }];
  const open = (rows: readonly Row[], row: Row) => {
    if (row.issue) {
      return SelectIssue({ issueNum: row.issue.issueNum });
    }
    const key = foldKey(rows, row);
    if (!key) {
      return;
    }
    setExpanded((before) => {
      const next = new Set(before);
      if (!next.delete(key)) {
        next.add(key);
      }
      return next;
    });
  };
  return { sections, open };
}
