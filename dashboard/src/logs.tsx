// The logs panel: every task session that recorded anything, newest first, and the
// log itself as text when a row is opened.
//
// Its list comes from `GET /api/logs` rather than from the folded task state,
// which is what makes it the place to look when nothing else can show a session:
// a task whose claim was released has no session on the board and no terminal in
// memory, but its log is still in Postgres.
//
// Text, not a terminal: terminals are live things to type into, and the tasks tab
// is where those are.

import { useMemo, useState } from "react";
import {
  getCoreRowModel,
  getExpandedRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import { plainText, type TaskState } from "event-orchid/react";
import { useSnapshot, useTaskLog, type TaskLogSummary } from "./api.ts";
import type { DashboardState } from "./fold.ts";
import { DataTable, useOneExpanded } from "./table.tsx";

// The session that just wrote is the one being debugged.
const NEWEST_FIRST: SortingState = [{ id: "lastAt", desc: true }];

export interface LogsProps {
  state: DashboardState;
  // A task id substring, sent to the server rather than applied here: the index is
  // capped, so a filter has to narrow the query and not the page. Lifted into `App`
  // so a task row can link into this view.
  filter: string;
  onFilter(filter: string): void;
}

// A recorded log and what the board still knows about the task it belongs to. The
// task can be gone from the fold entirely — the log outlives it.
interface ListedLog extends TaskLogSummary {
  task?: TaskState;
}

export function Logs({ state, filter, onFilter }: LogsProps) {
  const query = filter.trim();
  const { value, error } = useSnapshot<{ logs: TaskLogSummary[] }>(
    `/api/logs${query === "" ? "" : `?task=${encodeURIComponent(query)}`}`,
    { logs: [] },
  );

  const rows = useMemo<ListedLog[]>(
    () => value.logs.map((log) => ({ ...log, task: state.tasks.get(log.taskId) })),
    [value.logs, state.tasks],
  );

  const columns = useMemo<ColumnDef<ListedLog>[]>(
    () => [
      {
        id: "taskId",
        header: "task",
        accessorFn: ({ taskId }) => taskId,
        cell: ({ row }) => <code className="id">{row.original.taskId}</code>,
      },
      {
        id: "taskType",
        header: "type",
        accessorFn: ({ task }) => task?.taskType ?? "",
        meta: { className: "type" },
      },
      {
        id: "status",
        header: "task status",
        accessorFn: ({ task }) => task?.status ?? "",
        cell: ({ row }) => {
          const { task } = row.original;
          // A log outliving its task's place in the fold: said, not left blank.
          if (task === undefined) return <span className="count">no such task</span>;
          return <span className={`flag ${task.status}`}>{task.status}</span>;
        },
      },
      {
        id: "bytes",
        header: "size",
        accessorFn: ({ bytes }) => bytes,
        cell: ({ row }) => size(row.original.bytes),
        meta: { className: "count" },
      },
      {
        id: "lastAt",
        header: "last written",
        accessorFn: ({ lastAt }) => new Date(lastAt).getTime(),
        cell: ({ row }) => new Date(row.original.lastAt).toLocaleString(),
      },
    ],
    [],
  );

  const [sorting, setSorting] = useState<SortingState>(NEWEST_FIRST);
  const [expanded, onExpandedChange] = useOneExpanded();
  const table = useReactTable({
    data: rows,
    columns,
    getRowId: ({ taskId }) => taskId,
    state: { sorting, expanded },
    onSortingChange: setSorting,
    onExpandedChange,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getExpandedRowModel: getExpandedRowModel(),
  });

  return (
    <section data-testid="logs">
      <input
        className="filter"
        data-testid="log-filter"
        placeholder="filter by task id"
        value={filter}
        onChange={(event) => onFilter(event.target.value)}
      />
      {error !== undefined && (
        <p className="flag orphaned">Showing the last good read — refresh failed: {error}</p>
      )}
      {rows.length === 0 && (
        <p>
          {query === ""
            ? "No task session has recorded any output yet."
            : `No recorded log has a task id matching “${query}”.`}
        </p>
      )}
      <DataTable
        table={table}
        testId={(row) => `log-${row.original.taskId}`}
        expanded={({ original: { taskId } }) => <LogText taskId={taskId} />}
      />
    </section>
  );
}

/**
 * A task's recorded output as text. Rendered here and on the tasks tab, which shows
 * the same log where a live session's terminal would have been.
 */
export function LogText({ taskId }: { taskId: string }) {
  const { output, error } = useTaskLog(taskId);
  // Flattened here rather than on the server: the chunks are stored as the session
  // wrote them, and `orchid logs` still hands them over whole.
  const text = useMemo(() => (output === undefined ? undefined : plainText(output)), [output]);

  return (
    <pre className="log" data-testid={`log-text-${taskId}`}>
      {error ?? text ?? "loading…"}
    </pre>
  );
}

// Sizes as a reader compares them: whether a session wrote a line or a megabyte.
function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
