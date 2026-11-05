/* oxlint-disable stelis/no-inline-svg */
import { cn } from "cn";
import { Badge } from "./components/ui/badge.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "./components/ui/tooltip.tsx";
import type { Metrics, Row } from "./graph.ts";
import { tone, statusLabel, type Tone } from "./view.ts";

const x = (m: Metrics, lane: number) => lane * m.lane + m.lane / 2;
const y = (m: Metrics, row: number) => row * m.row + m.row / 2;

function railPath(m: Metrics, row: Row & { kind: "task" }, at: number): string {
  const bend = m.lane / 2;
  const from = y(m, at);
  const to = y(m, row.base);
  const lane = x(m, row.lane);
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
            d={railPath(metrics, row, at)}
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
  const node =
    row.kind === "task"
      ? {
          shade: row.planned ? "planned" : tone(row.task),
          lane: row.lane,
          label: row.task.title || "New task",
          taskId: row.task.taskId,
          content: (
            <>
              <span>{row.task.title || "New task"}</span>
              <Badge variant="outline" className="border-background/30 text-background">
                {statusLabel(row.task)}
              </Badge>
              {row.task.branch && <code className="font-mono">{row.task.branch}</code>}
            </>
          ),
        }
      : {
          shade: "commit" as const,
          lane: 0,
          label: row.commit.subject,
          taskId: undefined,
          content: (
            <>
              <code className="font-mono">{row.commit.sha.slice(0, 7)}</code>
              <span>{row.commit.subject}</span>
              <span className="text-background/70">{row.commit.at.slice(0, 10)}</span>
            </>
          ),
        };
  const { taskId } = node;
  return (
    <Tooltip>
      <TooltipTrigger
        aria-label={node.label}
        className={cn(
          "absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring",
          DOT[node.shade],
          taskId && "cursor-pointer",
          taskId &&
            taskId === selected &&
            "ring-2 ring-foreground ring-offset-2 ring-offset-background",
        )}
        style={{ left: x(metrics, node.lane), top: y(metrics, at) }}
        onClick={taskId ? () => onSelect(taskId) : undefined}
      />
      <TooltipContent side="right" className="flex-wrap">
        {node.content}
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
