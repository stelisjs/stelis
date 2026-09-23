import { useMemo, useState } from "react";
import {
  getCoreRowModel,
  getExpandedRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import type { Snapshot, WorkflowDefinition, WorkflowSnapshot } from "./api.ts";
import { DataTable, useOneExpanded } from "./table.tsx";

export function Workflows({
  snapshot,
  onShowEvents,
}: {
  snapshot: Snapshot<WorkflowSnapshot>;
  onShowEvents(query: string): void;
}) {
  const { definitions, workflows } = snapshot.value;
  const rows = useMemo(
    () => [
      ...definitions,
      ...[...new Set(workflows.map((instance) => instance.name))]
        .filter((name) => !definitions.some((def) => def.name === name))
        .map((name) => ({ name })),
    ],
    [definitions, workflows],
  );
  type Row = {
    name: string;
    triggers?: WorkflowDefinition["triggers"];
    concurrency?: WorkflowDefinition["concurrency"];
  };
  const columns = useMemo<ColumnDef<Row>[]>(
    () => [
      { accessorKey: "name", header: "workflow", meta: { className: "type" } },
      {
        id: "trigger",
        header: "trigger",
        accessorFn: ({ triggers }) =>
          triggers
            ? triggers
                .map((trigger) =>
                  trigger.kind === "cron" ? `cron(${trigger.expression})` : trigger.name,
                )
                .join(", ")
            : "not in config",
      },
      {
        id: "next",
        header: "next",
        accessorFn: ({ triggers }) => {
          const times = (triggers ?? []).flatMap((trigger) =>
            trigger.kind === "cron" && trigger.nextAt !== undefined ? [trigger.nextAt] : [],
          );
          return times.length ? new Date(Math.min(...times)).toLocaleString() : "—";
        },
      },
      {
        id: "concurrency",
        header: "concurrency",
        accessorFn: ({ concurrency }) =>
          concurrency
            ? `${concurrency.limit === null ? "unlimited" : concurrency.limit} · ${concurrency.onOverlap}`
            : "—",
      },
      ...(["running", "queued", "done", "failed", "cancelled", "abandoned"] as const).map(
        (status) => ({
          id: status,
          header: status,
          accessorFn: ({ name }: Row) =>
            workflows.filter((instance) => instance.name === name && instance.status === status)
              .length,
          meta: { className: "count" },
        }),
      ),
    ],
    [workflows],
  );
  const [sorting, setSorting] = useState<SortingState>([]);
  const [expanded, onExpandedChange] = useOneExpanded();
  const table = useReactTable<Row>({
    data: rows,
    columns,
    getRowId: ({ name }) => name,
    state: { sorting, expanded },
    onSortingChange: setSorting,
    onExpandedChange,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getExpandedRowModel: getExpandedRowModel(),
  });
  return (
    <section data-testid="workflows">
      {snapshot.error && (
        <p className="flag failed">Could not refresh workflows: {snapshot.error}</p>
      )}
      {rows.length === 0 && <p>No workflow is declared in the config, and none has run.</p>}
      <DataTable
        table={table}
        testId={(row) => `workflow-${row.original.name}`}
        expanded={(row) => (
          <div>
            {workflows
              .filter((instance) => instance.name === row.original.name)
              .map((instance) => (
                <p key={instance.workflowId}>
                  <button onClick={() => onShowEvents(instance.workflowId)}>
                    {instance.workflowId}
                  </button>{" "}
                  <span className={`flag ${instance.status}`}>{instance.status}</span>{" "}
                  {instance.stepsCompleted} steps completed{instance.error && `: ${instance.error}`}
                </p>
              ))}
          </div>
        )}
      />
    </section>
  );
}
