// The tasks panel: every task the config declares, one row each, with its runs
// counted by where they stand: queued (dispatched, unclaimed), running, and
// how many there have ever been. The declared types come from the server, since
// only it has the config and a task with no run yet is invisible to the fold;
// the counts are folded here. A type the fold has runs for but the config no
// longer declares is still listed, flagged.
//
// A row opens into the type's details: its latest run, and, for a type a
// `crons` entry schedules, the schedule and the button that runs it now.

import { useMemo, useState } from "react";
import {
  getCoreRowModel,
  getExpandedRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import { useStelisClient, type TaskState } from "event-stelis/react";
import { reason, type CronHealth } from "./api.ts";
import {
  listedTasks,
  runCountsByType,
  zeroRunCounts,
  type DashboardState,
  type RunCounts,
} from "./fold.ts";
import { eta } from "./schedules.tsx";
import { DataTable, useOneExpanded } from "./table.tsx";

export interface TasksProps {
  state: DashboardState;
  // The task types the config declares, in declaration order.
  taskTypes: readonly string[];
  // The declared schedules, for the types a `crons` entry backs.
  crons: readonly CronHealth[];
  // Opens the runs tab narrowed to this task.
  onShowRuns(taskType: string): void;
}

// A task and its runs' counts, declared in the config or surviving it.
interface ListedTaskType {
  type: string;
  declared: boolean;
  counts: RunCounts;
  cron?: CronHealth;
  latest?: TaskState;
}

export function Tasks({ state, taskTypes, crons, onShowRuns }: TasksProps) {
  const client = useStelisClient();
  const [runError, setRunError] = useState<string>();

  const rows = useMemo<ListedTaskType[]>(() => {
    const counts = runCountsByType(state);
    const latest = new Map<string, TaskState>();
    for (const task of listedTasks(state)) latest.set(task.taskType, task);
    const undeclared = [...counts.keys()].filter((type) => !taskTypes.includes(type));
    const listed = (type: string, declared: boolean): ListedTaskType => ({
      type,
      declared,
      counts: counts.get(type) ?? zeroRunCounts,
      cron: crons.find((cron) => cron.taskType === type),
      latest: latest.get(type),
    });
    return [
      ...taskTypes.map((type) => listed(type, true)),
      ...undeclared.map((type) => listed(type, false)),
    ];
  }, [state, taskTypes, crons]);

  const runNow = async (taskType: string) => {
    try {
      const response = await fetch(
        `${client.url}/api/crons/${encodeURIComponent(taskType)}/run`,
        { method: "POST" },
      );
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
      setRunError(undefined);
    } catch (err) {
      setRunError(reason(err));
    }
  };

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
            onClick={(clicked) => {
              // The button sits in a row whose click opens the details.
              clicked.stopPropagation();
              onShowRuns(row.original.type);
            }}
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
  const [expanded, onExpandedChange] = useOneExpanded();
  const table = useReactTable({
    data: rows,
    columns,
    getRowId: ({ type }) => type,
    state: { sorting, expanded },
    onSortingChange: setSorting,
    onExpandedChange,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getExpandedRowModel: getExpandedRowModel(),
  });

  return (
    <section data-testid="tasks">
      {rows.length === 0 && <p>No task is declared in the config, and none has ever run.</p>}
      <DataTable
        table={table}
        testId={(row) => `task-type-${row.original.type}`}
        expanded={(row) => (
          <TaskTypeDetails
            listed={row.original}
            runError={runError}
            onRunNow={runNow}
            onShowRuns={onShowRuns}
          />
        )}
      />
    </section>
  );
}

function TaskTypeDetails({
  listed,
  runError,
  onRunNow,
  onShowRuns,
}: {
  listed: ListedTaskType;
  runError?: string;
  onRunNow(taskType: string): Promise<void>;
  onShowRuns(taskType: string): void;
}) {
  const { type, cron, latest } = listed;
  return (
    <div data-testid={`task-details-${type}`}>
      {latest === undefined ? (
        <p>Never dispatched.</p>
      ) : (
        <p>
          latest run <span className={`flag ${latest.status}`}>{latest.status}</span>,
          dispatched {latest.dispatchedAt.toLocaleString()}{" "}
          <button data-testid={`task-latest-${type}`} onClick={() => onShowRuns(type)}>
            open runs
          </button>
        </p>
      )}
      {cron !== undefined && (
        <p data-testid={`task-cron-${type}`}>
          schedule <code>{cron.cron}</code> running <code>{cron.script}</code>
          {cron.activeTaskId !== undefined ? (
            <span className="flag running"> running</span>
          ) : (
            <>, next {eta(cron.nextAt)}</>
          )}{" "}
          <button data-testid={`cron-run-${type}`} onClick={() => void onRunNow(type)}>
            run now
          </button>
        </p>
      )}
      {runError !== undefined && (
        <p className="flag failed" data-testid="task-run-error">
          run now failed: {runError}
        </p>
      )}
    </div>
  );
}
