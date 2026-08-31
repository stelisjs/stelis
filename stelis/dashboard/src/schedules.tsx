// The schedules panel: every `crons` entry, one row each, with its expression and
// script from the running process, its runs counted from the fold. Running one
// by hand lives on the tasks tab, in the type's own row.

import { useMemo, useState } from "react";
import {
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import type { CronHealth, Snapshot } from "./api.ts";
import { runCountsByType, zeroRunCounts, type DashboardState, type RunCounts } from "./fold.ts";
import { DataTable } from "./table.tsx";

export interface SchedulesProps {
  snapshot: Snapshot<{ crons: CronHealth[] }>;
  state: DashboardState;
  // Opens the runs tab narrowed to this schedule's task type.
  onShowRuns(taskType: string): void;
}

interface ListedSchedule extends CronHealth {
  counts: RunCounts;
}

export function Schedules({ snapshot, state, onShowRuns }: SchedulesProps) {
  const rows = useMemo<ListedSchedule[]>(() => {
    const counts = runCountsByType(state);
    return snapshot.value.crons.map((cron) => ({
      ...cron,
      counts: counts.get(cron.taskType) ?? zeroRunCounts,
    }));
  }, [snapshot.value.crons, state]);

  const columns = useMemo<ColumnDef<ListedSchedule>[]>(
    () => [
      { accessorKey: "taskType", header: "schedule", meta: { className: "type" } },
      { accessorKey: "cron", header: "cron" },
      { accessorKey: "script", header: "script" },
      {
        id: "next",
        header: "next",
        accessorFn: ({ nextAt }) => nextAt ?? Number.MAX_SAFE_INTEGER,
        cell: ({ row }) => (
          <span data-testid={`cron-next-${row.original.taskType}`}>
            {row.original.activeTaskId !== undefined ? (
              <span className="flag running">running</span>
            ) : (
              eta(row.original.nextAt)
            )}
          </span>
        ),
      },
      {
        id: "runs",
        header: "runs",
        accessorFn: ({ counts }) => counts.total,
        cell: ({ row }) => (
          <button
            data-testid={`cron-runs-${row.original.taskType}`}
            onClick={() => onShowRuns(row.original.taskType)}
          >
            {row.original.counts.total}
          </button>
        ),
        meta: { className: "count" },
      },
    ],
    [onShowRuns],
  );

  const [sorting, setSorting] = useState<SortingState>([]);
  const table = useReactTable({
    data: rows,
    columns,
    getRowId: ({ taskType }) => taskType,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  return (
    <section data-testid="schedules">
      {rows.length === 0 && <p>No cron is declared in the config.</p>}
      <DataTable table={table} testId={(row) => `cron-${row.original.taskType}`} />
    </section>
  );
}

// Refreshed by the snapshot poll, so a countdown moves at that cadence.
export function eta(nextAt?: number): string {
  if (nextAt === undefined) return "—";
  const seconds = Math.round((nextAt - Date.now()) / 1000);
  if (seconds <= 0) return "now";
  if (seconds < 60) return `in ${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `in ${minutes}m ${seconds % 60}s`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `in ${hours}h ${minutes % 60}m`;
  return new Date(nextAt).toLocaleString();
}
