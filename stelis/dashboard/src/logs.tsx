import { useMemo, useState } from "react";
import {
  getCoreRowModel,
  getExpandedRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import { plainText, type RunState } from "stelisjs/react";
import { useSnapshot, useRunLog, type RunLogSummary } from "./api.ts";
import type { DashboardState } from "./fold.ts";
import { DataTable, useOneExpanded } from "./table.tsx";

const NEWEST_FIRST: SortingState = [{ id: "lastAt", desc: true }];

export interface LogsProps {
  state: DashboardState;
  filter: string;
  onFilter(filter: string): void;
}

interface ListedLog extends RunLogSummary {
  run?: RunState;
}

export function Logs({ state, filter, onFilter }: LogsProps) {
  const query = filter.trim();
  const { value, error } = useSnapshot<{ logs: RunLogSummary[] }>(
    `/api/logs${query === "" ? "" : `?run=${encodeURIComponent(query)}`}`,
    { logs: [] },
  );

  const rows = useMemo<ListedLog[]>(
    () => value.logs.map((log) => ({ ...log, run: state.runs.get(log.runId) })),
    [value.logs, state.runs],
  );

  const columns = useMemo<ColumnDef<ListedLog>[]>(
    () => [
      {
        id: "runId",
        header: "run",
        accessorFn: ({ runId }) => runId,
        cell: ({ row }) => <code className="id">{row.original.runId}</code>,
      },
      {
        id: "runType",
        header: "type",
        accessorFn: ({ run }) => run?.runType ?? "",
        meta: { className: "type" },
      },
      {
        id: "status",
        header: "run status",
        accessorFn: ({ run }) => run?.status ?? "",
        cell: ({ row }) => {
          const { run } = row.original;
          if (run === undefined) return <span className="count">no such run</span>;
          return <span className={`flag ${run.status}`}>{run.status}</span>;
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
    getRowId: ({ runId }) => runId,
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
        placeholder="filter by run id"
        value={filter}
        onChange={(event) => onFilter(event.target.value)}
      />
      {error !== undefined && (
        <p className="flag orphaned">Showing the last good read; refresh failed: {error}</p>
      )}
      {rows.length === 0 && (
        <p>
          {query === ""
            ? "No run has recorded any output yet."
            : `No recorded log has a run id matching "${query}".`}
        </p>
      )}
      <DataTable
        table={table}
        testId={(row) => `log-${row.original.runId}`}
        expanded={({ original: { runId } }) => <LogText runId={runId} />}
      />
    </section>
  );
}

export function LogText({ runId }: { runId: string }) {
  const { output, error } = useRunLog(runId);
  const text = useMemo(() => (output === undefined ? undefined : plainText(output)), [output]);

  return (
    <pre className="log" data-testid={`log-text-${runId}`}>
      {error ?? text ?? "loading…"}
    </pre>
  );
}

function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
