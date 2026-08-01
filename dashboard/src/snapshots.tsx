// The two panels that are not a fold: pipeline instances and feeder health, both
// read from the running process rather than from the log.

import { useMemo, useState } from "react";
import {
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import type { FeederHealth, PipelineInstance, Snapshot } from "./api.ts";
import { DataTable } from "./table.tsx";

export interface PipelinesProps {
  snapshot: Snapshot<{ pipelines: PipelineInstance[] }>;
  // Sends the event log to the events this instance produced.
  onShowEvents(query: string): void;
}

export function Pipelines({ snapshot, onShowEvents }: PipelinesProps) {
  const { pipelines } = snapshot.value;
  const columns = useMemo<ColumnDef<PipelineInstance>[]>(
    () => [
      { accessorKey: "name", header: "pipeline" },
      {
        accessorKey: "status",
        header: "status",
        cell: ({ row }) => (
          <span className={`flag ${row.original.status}`} data-testid="pipeline-status">
            {row.original.status}
          </span>
        ),
      },
      {
        id: "state",
        header: "state",
        accessorFn: (instance) => stateLabel(instance.stateValue),
      },
      {
        id: "orphaned",
        header: "",
        accessorFn: (instance) => instance.orphanedOutcomes.length,
        cell: ({ row }) =>
          row.original.orphanedOutcomes.length > 0 && (
            <span className="flag orphaned" data-testid="pipeline-orphaned">
              {row.original.orphanedOutcomes.length} orphaned — re-trigger needed
            </span>
          ),
      },
      {
        id: "events",
        header: "",
        enableSorting: false,
        cell: ({ row }) => (
          <button onClick={() => onShowEvents(row.original.pipelineId)}>events</button>
        ),
      },
    ],
    [onShowEvents],
  );

  const [sorting, setSorting] = useState<SortingState>([]);
  const table = useReactTable({
    data: pipelines,
    columns,
    getRowId: (instance) => instance.pipelineId,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  return (
    <section data-testid="pipelines">
      <Stale error={snapshot.error} />
      {pipelines.length === 0 && <p>No pipeline instance has started.</p>}
      <DataTable table={table} testId={(row) => `pipeline-${row.original.pipelineId}`} />
    </section>
  );
}

const FEEDER_COLUMNS: ColumnDef<FeederHealth>[] = [
  { accessorKey: "name", header: "feeder" },
  {
    accessorKey: "status",
    header: "status",
    cell: ({ row }) => <span className={`flag ${row.original.status}`}>{row.original.status}</span>,
  },
  {
    accessorKey: "crashes",
    header: "crashes",
    cell: ({ row }) => `${row.original.crashes} crashes`,
  },
  { accessorKey: "lastError", header: "last error", enableSorting: false },
];

export function Feeders({ snapshot }: { snapshot: Snapshot<{ feeders: FeederHealth[] }> }) {
  const { feeders } = snapshot.value;
  const [sorting, setSorting] = useState<SortingState>([]);
  const table = useReactTable({
    data: feeders,
    columns: FEEDER_COLUMNS,
    getRowId: (feeder) => feeder.name,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  return (
    <section data-testid="feeders">
      <Stale error={snapshot.error} />
      {feeders.length === 0 && <p>This project declares no feeders.</p>}
      <DataTable table={table} testId={(row) => `feeder-${row.original.name}`} />
    </section>
  );
}

function Stale({ error }: { error?: string }) {
  if (error === undefined) return null;
  return <p className="flag orphaned">Showing the last good read — refresh failed: {error}</p>;
}

// A machine in a nested state reports an object rather than a string.
function stateLabel(stateValue: unknown): string {
  if (stateValue === undefined) return "";
  return typeof stateValue === "string" ? stateValue : JSON.stringify(stateValue);
}
