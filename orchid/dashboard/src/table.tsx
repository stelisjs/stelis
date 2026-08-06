// The table every panel renders through. A panel declares its columns and hands
// over its rows; sorting, and which row is open, live in the table instance.
//
// Rows are keyed by the thing they show — a task id, an event id — rather than by
// position, so the row that is open stays open as the log grows and as the sort
// changes under it.

import { Fragment, useState, type ReactNode } from "react";
import {
  flexRender,
  type ExpandedState,
  type OnChangeFn,
  type Row,
  type RowData,
  type Table,
} from "@tanstack/react-table";

declare module "@tanstack/react-table" {
  // The type parameters are the ones the library declares: an augmentation has to
  // repeat them to be the same interface.
  interface ColumnMeta<TData extends RowData, TValue> {
    // Put on every cell in the column: the dashboard styles a few by the role
    // they play in a row rather than by which column they are.
    className?: string;
  }
}

export interface DataTableProps<T> {
  table: Table<T>;
  // What identifies a row to a test — and to a human reading the DOM.
  testId?(row: Row<T>): string;
  // What an open row shows, in a full-width row beneath it. A table without one
  // has no rows to open.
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
                <td key={cell.id} className={cell.column.columnDef.meta?.className}>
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

/**
 * Expansion state for a panel that opens one row at a time: opening a second row
 * closes the first, which is what keeps a card-sized detail view readable.
 */
export function useOneExpanded(): [ExpandedState, OnChangeFn<ExpandedState>] {
  const [open, setOpen] = useState<string>();
  const expanded: ExpandedState = open === undefined ? {} : { [open]: true };
  const change: OnChangeFn<ExpandedState> = (updater) => {
    const next = typeof updater === "function" ? updater(expanded) : updater;
    // Everything the table would have open, minus the row that already was:
    // whatever is left is the row just clicked, and closing leaves nothing.
    setOpen(
      typeof next === "boolean"
        ? undefined
        : Object.keys(next).find((id) => next[id] === true && id !== open),
    );
  };
  return [expanded, change];
}
