import { useMemo, useState } from "react";
import {
  getCoreRowModel,
  getExpandedRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import type { Envelope } from "stelisjs/react";
import { lineageOf, type DashboardState } from "./fold.ts";
import { DataTable, useOneExpanded } from "./table.tsx";

const PREVIEW_LIMIT = 90;

const NEWEST_FIRST: SortingState = [{ id: "position", desc: true }];

const COLUMNS: ColumnDef<Envelope>[] = [
  { accessorKey: "position", header: "#", meta: { className: "count" } },
  { accessorKey: "type", header: "type", meta: { className: "type" } },
  { accessorKey: "origin", header: "origin" },
  {
    accessorKey: "timestamp",
    header: "time",
    cell: ({ row }) => row.original.timestamp.toLocaleTimeString(),
  },
  {
    id: "payload",
    header: "payload",
    accessorFn: (event) => preview(event.payload),
    enableSorting: false,
    meta: { className: "preview" },
  },
];

export interface EventLogProps {
  state: DashboardState;
  filter: string;
  onFilter(filter: string): void;
}

export function EventLog({ state, filter, onFilter }: EventLogProps) {
  const matching = useMemo(
    () => state.events.filter((event) => matches(event, filter)),
    [state.events, filter],
  );
  const [sorting, setSorting] = useState<SortingState>(NEWEST_FIRST);
  const [expanded, onExpandedChange] = useOneExpanded();
  const table = useReactTable({
    data: matching,
    columns: COLUMNS,
    getRowId: (event) => event.id,
    state: { sorting, expanded },
    onSortingChange: setSorting,
    onExpandedChange,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getExpandedRowModel: getExpandedRowModel(),
  });

  return (
    <section data-testid="event-log">
      <input
        className="filter"
        data-testid="event-filter"
        placeholder="filter by type, origin, id or correlation"
        value={filter}
        onChange={(event) => onFilter(event.target.value)}
      />
      <DataTable
        table={table}
        testId={(row) => `event-${row.original.id}`}
        expanded={(row) => <Details event={row.original} state={state} />}
      />
    </section>
  );
}

function Details({ event, state }: { event: Envelope; state: DashboardState }) {
  const lineage = useMemo(() => lineageOf(state, event), [state.events, event]);
  return (
    <div className="lineage" data-testid={`envelope-${event.id}`}>
      <pre>{JSON.stringify(event, null, 2)}</pre>
      <h3>caused by</h3>
      <ol data-testid="causation">
        {lineage.causation.map((step) => (
          <li key={step.id} className={step.id === event.id ? "type" : undefined}>
            {step.position} {step.type} ({step.origin})
          </li>
        ))}
      </ol>
      <h3>correlated ({lineage.correlated.length})</h3>
      <ol data-testid="correlated">
        {lineage.correlated.map((step) => (
          <li key={step.id}>
            {step.position} {step.type}
          </li>
        ))}
      </ol>
    </div>
  );
}

function matches(event: Envelope, filter: string): boolean {
  if (filter === "") return true;
  const needle = filter.toLowerCase();
  return [
    event.type,
    event.origin,
    event.id,
    event.correlationId,
    event.causationId,
    event.workflowId,
    event.runId,
    JSON.stringify(event.payload),
  ].some((field) => field?.toLowerCase().includes(needle));
}

function preview(payload: unknown): string {
  const json = JSON.stringify(payload) ?? "";
  return json.length > PREVIEW_LIMIT ? `${json.slice(0, PREVIEW_LIMIT)}…` : json;
}
