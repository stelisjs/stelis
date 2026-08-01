// @vitest-environment happy-dom

// What every panel's table does, on a table of nothing in particular: a header
// that sorts, and a row that opens — one at a time.

import { useState } from "react";
import {
  getCoreRowModel,
  getExpandedRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import { afterEach, expect, test } from "vitest";
import { click, mount, type Mounted } from "../../test/helpers/react.js";
import { DataTable, useOneExpanded } from "../src/table.tsx";

interface Feeder {
  name: string;
  crashes: number;
}

const FEEDERS: Feeder[] = [
  { name: "beta", crashes: 2 },
  { name: "alpha", crashes: 3 },
  { name: "gamma", crashes: 1 },
];

const COLUMNS: ColumnDef<Feeder>[] = [
  { accessorKey: "name", header: "feeder" },
  { accessorKey: "crashes", header: "crashes" },
  { id: "actions", header: "", enableSorting: false, cell: () => <button>restart</button> },
];

let mounted: Mounted | undefined;

afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
});

function Panel({ openable = true }: { openable?: boolean }) {
  const [sorting, setSorting] = useState<SortingState>([]);
  const [expanded, onExpandedChange] = useOneExpanded();
  const table = useReactTable({
    data: FEEDERS,
    columns: COLUMNS,
    getRowId: (feeder) => feeder.name,
    state: { sorting, expanded },
    onSortingChange: setSorting,
    onExpandedChange,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getExpandedRowModel: getExpandedRowModel(),
  });
  return (
    <DataTable
      table={table}
      testId={(row) => `row-${row.original.name}`}
      expanded={
        openable
          ? (row) => <p data-testid={`card-${row.original.name}`}>{row.original.name} card</p>
          : undefined
      }
    />
  );
}

function headers(node: Mounted): HTMLElement[] {
  return [...node.container.querySelectorAll("th")] as HTMLElement[];
}

function order(node: Mounted): string[] {
  return [...node.container.querySelectorAll("tbody tr[data-testid]")].map(
    (row) => row.getAttribute("data-testid")?.replace("row-", "") ?? "",
  );
}

function cards(node: Mounted): string[] {
  return [...node.container.querySelectorAll('[data-testid^="card-"]')].map(
    (card) => card.getAttribute("data-testid")?.replace("card-", "") ?? "",
  );
}

test("rows keep the order they arrive in until a header sorts them", async () => {
  mounted = await mount(<Panel />);
  expect(headers(mounted).map((header) => header.textContent)).toEqual(["feeder", "crashes", ""]);
  expect(order(mounted)).toEqual(["beta", "alpha", "gamma"]);

  await click(headers(mounted)[0]!);
  expect(order(mounted)).toEqual(["alpha", "beta", "gamma"]);

  await click(headers(mounted)[0]!);
  expect(order(mounted)).toEqual(["gamma", "beta", "alpha"]);

  // Sorting on a second column replaces the first: one sort at a time.
  await click(headers(mounted)[1]!);
  expect(order(mounted)).toEqual(["alpha", "beta", "gamma"]);
});

test("a column that does not sort is not a button", async () => {
  mounted = await mount(<Panel />);
  const actions = headers(mounted)[2]!;
  expect(actions.className).toBe("");

  await click(actions);
  expect(order(mounted)).toEqual(["beta", "alpha", "gamma"]);
});

test("opening a row closes the one already open", async () => {
  mounted = await mount(<Panel />);
  expect(cards(mounted)).toEqual([]);

  await click(mounted.container.querySelector('[data-testid="row-beta"]'));
  expect(cards(mounted)).toEqual(["beta"]);

  await click(mounted.container.querySelector('[data-testid="row-gamma"]'));
  expect(cards(mounted)).toEqual(["gamma"]);

  await click(mounted.container.querySelector('[data-testid="row-gamma"]'));
  expect(cards(mounted)).toEqual([]);
});

test("a table with nothing to open has no rows that respond to a click", async () => {
  mounted = await mount(<Panel openable={false} />);
  const row = mounted.container.querySelector('[data-testid="row-beta"]')!;
  expect(row.className).toBe("");

  await click(row);
  expect(cards(mounted)).toEqual([]);
});
