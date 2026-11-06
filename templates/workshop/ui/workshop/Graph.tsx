/* oxlint-disable stelis/no-inline-svg */
import { cn } from "cn";
import { Badge } from "./components/ui/badge.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "./components/ui/tooltip.tsx";
import type { Metrics, Row } from "./graph.ts";
import { tone, statusLabel, type Tone } from "./view.ts";

const x = (m: Metrics, lane: number) => lane * m.lane + m.lane / 2;
const y = (m: Metrics, row: number) => row * m.row + m.row / 2;

function railPath(m: Metrics, rows: readonly Row[], row: Row & { kind: "task" }, at: number) {
  const bend = m.lane / 2;
  const from = y(m, at);
  const lane = x(m, row.lane);
  const next = rows.findIndex(
    (candidate, index) =>
      index > at && index < row.base && candidate.kind === "task" && candidate.lane === row.lane,
  );
  if (next >= 0) return `M ${lane} ${from} L ${lane} ${y(m, next)}`;
  const to = y(m, row.base);
  return [
    `M ${lane} ${from}`,
    `L ${lane} ${to - bend}`,
    `Q ${lane} ${to} ${lane - bend} ${to}`,
    `L ${x(m, 0)} ${to}`,
  ].join(" ");
}

const RAIL: Record<Tone, string> = {
  planned: "stroke-muted-foreground [stroke-dasharray:3_3]",
  active: "stroke-rail",
  done: "stroke-done",
  failed: "stroke-destructive",
};

const DOT: Record<Tone | "commit", string> = {
  commit: "border-2 border-muted-foreground bg-card",
  planned: "border-2 border-muted-foreground bg-card",
  active: "bg-rail",
  done: "bg-done",
  failed: "bg-destructive",
};

function Lines({
  rows,
  lanes,
  metrics,
}: {
  rows: readonly Row[];
  lanes: number;
  metrics: Metrics;
}) {
  const first = rows.findIndex((row) => row.kind === "commit");
  const height = rows.length * metrics.row;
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
          y1={y(metrics, first)}
          x2={x(metrics, 0)}
          y2={height}
        />
      )}
      {rows.map((row, at) =>
        row.kind === "task" ? (
          <path
            key={row.key}
            className={cn("fill-none stroke-2", RAIL[row.planned ? "planned" : tone(row.task)])}
            d={railPath(metrics, rows, row, at)}
          />
        ) : null,
      )}
    </svg>
  );
}

function Dot({
  row,
  at,
  metrics,
  selected,
  onSelect,
}: {
  row: Row;
  at: number;
  metrics: Metrics;
  selected?: string;
  onSelect: (taskId: string) => void;
}) {
  const { task } = row;
  const commit = row.kind === "commit" ? row.commit : undefined;
  const shade =
    row.kind === "task" ? (row.planned ? "planned" : tone(row.task)) : task ? tone(task) : "commit";
  const lane = row.kind === "task" ? row.lane : 0;
  const taskId = task?.taskId;
  return (
    <Tooltip>
      <TooltipTrigger
        aria-label={task ? task.title || "New task" : commit?.subject}
        className={cn(
          "absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring",
          DOT[shade],
          taskId && "cursor-pointer",
          taskId &&
            taskId === selected &&
            "ring-2 ring-foreground ring-offset-2 ring-offset-background",
        )}
        style={{ left: x(metrics, lane), top: y(metrics, at) }}
        onClick={taskId ? () => onSelect(taskId) : undefined}
      />
      <TooltipContent side="right" className="flex-wrap">
        {commit && <code className="font-mono">{commit.sha.slice(0, 7)}</code>}
        {task ? (
          <>
            <span>{task.title || "New task"}</span>
            <Badge variant="outline" className="border-background/30 text-background">
              {statusLabel(task)}
            </Badge>
            {task.branch && <code className="font-mono">{task.branch}</code>}
          </>
        ) : (
          <span>{commit?.subject}</span>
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
  selected?: string;
  onSelect: (taskId: string) => void;
  className?: string;
}) {
  return (
    <div
      className={cn("relative shrink-0", className)}
      style={{ width: lanes * metrics.lane, height: rows.length * metrics.row }}
    >
      <Lines rows={rows} lanes={lanes} metrics={metrics} />
      {rows.map((row, at) => (
        <Dot
          key={row.key}
          row={row}
          at={at}
          metrics={metrics}
          selected={selected}
          onSelect={onSelect}
        />
      ))}
    </div>
  );
}
