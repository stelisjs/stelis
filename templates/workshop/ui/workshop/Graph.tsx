/* oxlint-disable stelis/no-inline-svg */
import { cn } from "cn";
import { useState } from "react";
import { useShallow } from "stelisjs/react";
import { Badge } from "./components/ui/badge.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "./components/ui/tooltip.tsx";
import {
  foldKey,
  graphRows,
  joinLane,
  laneCount,
  layout,
  type Metrics,
  type Row,
} from "./graph.ts";
import { useCommands, useStore } from "./store.ts";
import { moreCommits, tone, statusLabel, type Tone } from "./view.ts";

const x = (m: Metrics, lane: number) => lane * m.lane + m.lane / 2;

function railPath(
  m: Metrics,
  rows: readonly Row[],
  centers: readonly number[],
  row: Row & { kind: "issue" },
  at: number,
) {
  const bend = m.lane / 2;
  const from = centers[at] ?? 0;
  const lane = x(m, row.lane);
  const next = rows.findIndex(
    (candidate, index) =>
      index > at && index < row.base && candidate.kind === "issue" && candidate.lane === row.lane,
  );
  if (next >= 0) return `M ${lane} ${from} L ${lane} ${centers[next]}`;
  const to =
    row.base === at ? from + m.row / 2 : (centers[row.base] ?? (centers.at(-1) ?? 0) + m.row / 2);
  return [
    `M ${lane} ${from}`,
    `L ${lane} ${to - bend}`,
    `Q ${lane} ${to} ${lane - bend} ${to}`,
    `L ${x(m, joinLane(rows, row))} ${to}`,
  ].join(" ");
}

const RAIL: Record<Tone, string> = {
  planned: "stroke-muted-foreground [stroke-dasharray:3_3]",
  active: "stroke-rail",
  done: "stroke-done",
  merged: "stroke-muted-foreground",
  failed: "stroke-destructive",
};

const DOT: Record<Tone | "commit", string> = {
  commit: "border-2 border-muted-foreground bg-card",
  planned: "border-2 border-muted-foreground bg-card",
  active: "bg-rail animate-blink motion-reduce:animate-none",
  done: "bg-done",
  merged: "bg-merged",
  failed: "bg-destructive",
};

function Lines({
  rows,
  lanes,
  metrics,
  centers,
  height,
}: {
  rows: readonly Row[];
  lanes: number;
  metrics: Metrics;
  centers: readonly number[];
  height: number;
}) {
  const first = rows.findIndex((row) => row.kind !== "issue" || !row.issue.parent);
  const top =
    rows[first]?.kind === "issue" ? (centers[first] ?? 0) + metrics.row / 2 : centers[first];
  return (
    <svg
      className="absolute inset-0"
      width={lanes * metrics.lane}
      height={height}
      aria-hidden="true"
    >
      {first >= 0 && (
        <line
          className="stroke-border stroke-2"
          x1={x(metrics, 0)}
          y1={top}
          x2={x(metrics, 0)}
          y2={height}
        />
      )}
      {rows.map((row, at) =>
        row.kind === "issue" ? (
          <path
            key={row.key}
            className={cn("fill-none stroke-2", RAIL[row.planned ? "planned" : tone(row.issue)])}
            d={railPath(metrics, rows, centers, row, at)}
          />
        ) : null,
      )}
    </svg>
  );
}

function Dot({
  row,
  center,
  metrics,
  selected,
  onSelect,
}: {
  row: Row;
  center: number;
  metrics: Metrics;
  selected?: number;
  onSelect: (row: Row) => void;
}) {
  const { issue } = row;
  const commits = row.kind === "commits" ? row.commits : row.kind === "commit" ? [row.commit] : [];
  const commit = commits.length === 1 ? commits[0] : undefined;
  const shade =
    row.kind === "issue"
      ? row.planned
        ? "planned"
        : tone(row.issue)
      : issue
        ? tone(issue)
        : "commit";
  const lane = row.kind === "issue" ? row.lane : 0;
  const label = issue
    ? issue.title || "New issue"
    : (commit?.subject ?? moreCommits(commits.length));
  return (
    <Tooltip>
      <TooltipTrigger
        aria-label={label}
        className={cn(
          "absolute -translate-x-1/2 -translate-y-1/2 cursor-pointer rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring",
          issue ? "size-2" : "size-1.5",
          DOT[shade],
          issue &&
            issue.issueNum === selected &&
            "ring-2 ring-foreground ring-offset-2 ring-offset-background",
        )}
        style={{ left: x(metrics, lane), top: center }}
        onClick={() => onSelect(row)}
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
  lanes,
  metrics,
  selected,
  onSelect,
  className,
}: {
  rows: readonly Row[];
  lanes: number;
  metrics: Metrics;
  selected?: number;
  onSelect: (row: Row) => void;
  className?: string;
}) {
  const { centers, height } = layout(metrics, rows);
  return (
    <div
      className={cn("relative shrink-0", className)}
      style={{ width: lanes * metrics.lane, height }}
    >
      <Lines rows={rows} lanes={lanes} metrics={metrics} centers={centers} height={height} />
      {rows.map((row, at) => (
        <Dot
          key={row.key}
          row={row}
          center={centers[at] ?? 0}
          metrics={metrics}
          selected={selected}
          onSelect={onSelect}
        />
      ))}
    </div>
  );
}

export function useGraph() {
  const { issues, repository } = useStore(
    useShallow((state) => ({ issues: state.issues, repository: state.repository })),
  );
  const { SelectIssue } = useCommands();
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const rows = graphRows(issues, repository?.commits ?? [], expanded);
  const open = (row: Row) => {
    if (row.issue) return SelectIssue({ issueNum: row.issue.issueNum });
    const key = foldKey(rows, row);
    if (!key) return;
    setExpanded((before) => {
      const next = new Set(before);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  };
  return { rows, lanes: laneCount(rows), open };
}
