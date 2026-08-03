// The tasks panel: every task the config declares, one row each, with its runs
// counted by where they stand — queued (dispatched, unclaimed), running, and
// how many there have ever been. The declared types come from the server, since
// only it has the config and a task with no run yet is invisible to the fold;
// the counts are folded here. A type the fold has runs for but the config no
// longer declares is still listed, flagged.

import { useMemo, useState } from "react";
import {
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import { runCountsByType, zeroRunCounts, type DashboardState, type RunCounts } from "./fold.ts";
import { DataTable } from "./table.tsx";

export interface TasksProps {
  state: DashboardState;
  // The task types the config declares, in declaration order.
  taskTypes: readonly string[];
  // Opens the runs tab narrowed to this task.
  onShowRuns(taskType: string): void;
}

// A task and its runs' counts — declared in the config, or surviving it.
interface ListedTaskType {
  type: string;
  declared: boolean;
  counts: RunCounts;
}

export function Tasks({ state, taskTypes, onShowRuns }: TasksProps) {
  const rows = useMemo<ListedTaskType[]>(() => {
    const counts = runCountsByType(state);
    const undeclared = [...counts.keys()].filter((type) => !taskTypes.includes(type));
    return [
      ...taskTypes.map((type) => ({
        type,
        declared: true,
        counts: counts.get(type) ?? zeroRunCounts,
      })),
      ...undeclared.map((type) => ({ type, declared: false, counts: counts.get(type)! })),
    ];
  }, [state, taskTypes]);

  const columns = useMemo<ColumnDef<ListedTaskType>[]>(
    () => [
      {
        id: "type",
        header: "task",
        accessorFn: ({ type }) => type,
        cell: ({ row }) => (
          <>
            {row.original.type}
            {!row.original.declared && <span className="flag failed"> not in config</span>}
          </>
        ),
        meta: { className: "type" },
      },
      {
        id: "runs",
        header: "runs",
        accessorFn: ({ counts }) => counts.total,
        cell: ({ row }) => (
          <button
            data-testid={`task-runs-${row.original.type}`}
            onClick={() => onShowRuns(row.original.type)}
          >
            {row.original.counts.total}
          </button>
        ),
        meta: { className: "count" },
      },
      {
        id: "queued",
        header: "queued",
        accessorFn: ({ counts }) => counts.queued,
        cell: ({ row }) => (
          <span data-testid={`task-queued-${row.original.type}`}>
            {row.original.counts.queued}
          </span>
        ),
        meta: { className: "count" },
      },
      {
        id: "running",
        header: "running",
        accessorFn: ({ counts }) => counts.running,
        cell: ({ row }) => (
          <span data-testid={`task-running-${row.original.type}`}>
            {row.original.counts.running}
          </span>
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
    getRowId: ({ type }) => type,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  return (
    <section data-testid="tasks">
      {rows.length === 0 && <p>No task is declared in the config, and none has ever run.</p>}
      <DataTable table={table} testId={(row) => `task-type-${row.original.type}`} />
    </section>
  );
}
