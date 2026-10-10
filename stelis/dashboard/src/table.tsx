import { Fragment, useState, type ReactNode } from "react";
import {
  flexRender,
  type Cell,
  type ExpandedState,
  type OnChangeFn,
  type Row,
  type Table,
} from "@tanstack/react-table";

export function cellClassName<T>(cell: Cell<T, unknown>): string | undefined {
  return (cell.column.columnDef.meta as { className?: string } | undefined)?.className;
}

export interface DataTableProps<T> {
  table: Table<T>;
  testId?(row: Row<T>): string;
  expanded?(row: Row<T>): ReactNode;
}

export function DataTable<T>({ table, testId, expanded }: DataTableProps<T>) {
  const width = table.getVisibleLeafColumns().length;
  return (
    <table>
      <thead>
        {table.getHeaderGroups().map((group) => (
          <tr key={group.id}>
            {group.headers.map((header) => (
              <th
                key={header.id}
                className={header.column.getCanSort() ? "sortable" : undefined}
                onClick={header.column.getToggleSortingHandler()}
              >
                {flexRender(header.column.columnDef.header, header.getContext())}
                <Sort direction={header.column.getIsSorted()} />
              </th>
            ))}
          </tr>
        ))}
      </thead>
      <tbody>
        {table.getRowModel().rows.map((row) => (
          <Fragment key={row.id}>
            <tr
              data-testid={testId?.(row)}
              className={expanded ? "expandable" : undefined}
              onClick={expanded ? () => row.toggleExpanded() : undefined}
            >
              {row.getVisibleCells().map((cell) => (
                <td key={cell.id} className={cellClassName(cell)}>
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </td>
              ))}
            </tr>
            {row.getIsExpanded() && expanded && (
              <tr>
                <td colSpan={width}>{expanded(row)}</td>
              </tr>
            )}
          </Fragment>
        ))}
      </tbody>
    </table>
  );
}

function Sort({ direction }: { direction: false | "asc" | "desc" }) {
  if (direction === false) return null;
  return <span className="sort">{direction === "asc" ? "↑" : "↓"}</span>;
}

export function useOneExpanded(): [ExpandedState, OnChangeFn<ExpandedState>] {
  const [open, setOpen] = useState<string>();
  const expanded: ExpandedState = open === undefined ? {} : { [open]: true };
  const change: OnChangeFn<ExpandedState> = (updater) => {
    const next = typeof updater === "function" ? updater(expanded) : updater;
    const justClicked =
      typeof next === "boolean"
        ? undefined
        : Object.keys(next).find((id) => next[id] === true && id !== open);
    setOpen(justClicked);
  };
  return [expanded, change];
}
