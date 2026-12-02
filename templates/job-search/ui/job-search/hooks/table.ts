import { createTableHook } from "@tanstack/react-table";
import { ColumnHeader } from "../components/data-table/data-table-column-header.tsx";
import { DataTablePagination } from "../components/data-table/data-table-pagination.tsx";
import { DataTableViewOptions } from "../components/data-table/data-table-view-options.tsx";
import { features } from "./features.ts";

export const {
  createAppColumnHelper,
  useAppTable,
  useTableContext,
  useHeaderContext,
} = createTableHook({
  features,
  manualSorting: true,
  manualFiltering: true,
  manualPagination: true,
  tableComponents: {
    Pagination: DataTablePagination,
    ViewOptions: DataTableViewOptions,
  },
  headerComponents: { ColumnHeader },
});
