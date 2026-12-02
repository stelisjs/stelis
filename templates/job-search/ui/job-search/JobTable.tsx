import type { OnChangeFn, SortingState, Updater } from "@tanstack/react-table";
import { Search } from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";
import {
  JobStatus,
  Remote,
  Seniority,
  SortColumn,
  type JobAdRow,
  type JobAdsPage,
  type JobAdsView,
} from "../../events/schema.ts";
import {
  DataTableFacetedFilter,
  type FacetOption,
} from "./components/data-table/data-table-faceted-filter.tsx";
import { Badge } from "./components/ui/badge.tsx";
import { Button } from "./components/ui/button.tsx";
import { Checkbox } from "./components/ui/checkbox.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./components/ui/dropdown-menu.tsx";
import { Input } from "./components/ui/input.tsx";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "./components/ui/table.tsx";
import { createAppColumnHelper, useAppTable } from "./hooks/table.ts";
import { useCommands, useStore } from "./store.ts";
import {
  countryOf,
  dayOf,
  EMPLOYMENT_LABEL,
  experienceOf,
  REMOTE_LABEL,
  salaryOf,
  SENIORITY_LABEL,
  STATUS_LABEL,
} from "./view.ts";

const TEXT_DELAY = 300;

const apply = <Value,>(updater: Updater<Value>, current: Value): Value =>
  typeof updater === "function"
    ? (updater as (old: Value) => Value)(current)
    : updater;

export function StatusMenu({ row }: { row: JobAdRow }) {
  const { SetJobAdStatus } = useCommands();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Status of job #${row.jobNum}`}
            onClick={(event) => event.stopPropagation()}
          />
        }
      >
        <Badge variant={row.status === "shortlisted" ? "default" : "secondary"}>
          {STATUS_LABEL[row.status]}
        </Badge>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {JobStatus.options.map((status) => (
          <DropdownMenuItem
            key={status}
            onClick={(event) => {
              event.stopPropagation();
              SetJobAdStatus({ jobNum: row.jobNum, status });
            }}
          >
            {STATUS_LABEL[status]}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const columnHelper = createAppColumnHelper<JobAdRow>();

const columns = columnHelper.columns([
  columnHelper.accessor("title", {
    header: ({ header }) => <header.ColumnHeader />,
    meta: { label: "Title" },
    enableHiding: false,
  }),
  columnHelper.accessor("company", {
    header: ({ header }) => <header.ColumnHeader />,
    cell: ({ row }) => {
      const { company, recruiter } = row.original;
      return (
        <span className="truncate">
          {company}
          {recruiter !== undefined && (
            <span className="text-muted-foreground">
              {" "}
              {recruiter === company ? "recruiter" : `via ${recruiter}`}
            </span>
          )}
        </span>
      );
    },
    meta: { label: "Company" },
  }),
  columnHelper.accessor("location", {
    header: ({ header }) => <header.ColumnHeader />,
    meta: { label: "Location" },
  }),
  columnHelper.accessor("country", {
    header: ({ header }) => <header.ColumnHeader />,
    cell: ({ getValue }) => countryOf(getValue()),
    meta: { label: "Country" },
  }),
  columnHelper.accessor("remote", {
    header: ({ header }) => <header.ColumnHeader />,
    cell: ({ getValue }) => REMOTE_LABEL[getValue()],
    meta: { label: "Remote" },
  }),
  columnHelper.accessor("seniority", {
    header: ({ header }) => <header.ColumnHeader />,
    cell: ({ getValue }) => SENIORITY_LABEL[getValue()],
    meta: { label: "Seniority" },
  }),
  columnHelper.accessor("employment", {
    header: ({ header }) => <header.ColumnHeader />,
    cell: ({ getValue }) => EMPLOYMENT_LABEL[getValue()],
    meta: { label: "Employment" },
  }),
  columnHelper.accessor("experience", {
    header: ({ header }) => <header.ColumnHeader />,
    cell: ({ getValue }) => experienceOf(getValue()),
    meta: { label: "Experience" },
  }),
  columnHelper.accessor("stack", {
    header: ({ header }) => <header.ColumnHeader />,
    cell: ({ getValue }) => (
      <span className="flex gap-1">
        {getValue().map((technology) => (
          <Badge key={technology} variant="outline">
            {technology}
          </Badge>
        ))}
      </span>
    ),
    enableSorting: false,
    meta: { label: "Stack" },
  }),
  columnHelper.accessor("salary", {
    header: ({ header }) => <header.ColumnHeader />,
    cell: ({ getValue }) => salaryOf(getValue()),
    meta: { label: "Salary" },
  }),
  columnHelper.accessor("eligibility", {
    header: ({ header }) => <header.ColumnHeader />,
    enableSorting: false,
    meta: { label: "Eligibility" },
  }),
  columnHelper.accessor("source", {
    header: ({ header }) => <header.ColumnHeader />,
    meta: { label: "Source" },
  }),
  columnHelper.accessor("postedAt", {
    header: ({ header }) => <header.ColumnHeader />,
    cell: ({ getValue }) => dayOf(getValue()),
    meta: { label: "Posted" },
  }),
  columnHelper.accessor("applyBy", {
    header: ({ header }) => <header.ColumnHeader />,
    cell: ({ getValue }) => dayOf(getValue()),
    meta: { label: "Apply by" },
  }),
  columnHelper.accessor("foundAt", {
    header: ({ header }) => <header.ColumnHeader />,
    cell: ({ getValue }) => dayOf(getValue()),
    meta: { label: "Found" },
  }),
  columnHelper.accessor("searchNum", {
    header: ({ header }) => <header.ColumnHeader />,
    cell: ({ getValue }) => {
      const searchNum = getValue();
      return searchNum === undefined ? "" : `#${searchNum}`;
    },
    meta: { label: "Search" },
  }),
  columnHelper.accessor("status", {
    header: ({ header }) => <header.ColumnHeader />,
    cell: ({ row }) => <StatusMenu row={row.original} />,
    meta: { label: "Status" },
  }),
]);

type Facet = keyof JobAdsPage["facets"];

function useDelayed(text: string, onSettled: (text: string) => void) {
  const [draft, setDraft] = useState(text);
  const [shown, setShown] = useState(text);
  const settle = useRef(onSettled);
  useEffect(() => {
    settle.current = onSettled;
  });
  if (shown !== text) {
    setShown(text);
    setDraft(text);
  }
  useEffect(() => {
    if (draft === text) {
      return;
    }
    const timer = setTimeout(() => settle.current(draft), TEXT_DELAY);
    return () => clearTimeout(timer);
  }, [draft, text]);
  return [draft, setDraft] as const;
}

export function JobTable() {
  const view = useStore((state) => state.view);
  const { rows, total, facets } = useStore((state) => state.listed);
  const hidden = useStore((state) => state.hiddenColumns);
  const { ChangeJobAdsView, ChangeColumnVisibility, OpenJob } = useCommands();
  const change = (patch: Partial<JobAdsView>) =>
    ChangeJobAdsView({ ...view, page: 0, ...patch });
  const [text, setText] = useDelayed(view.text ?? "", (settled) =>
    change({ text: settled.trim() || undefined }),
  );

  const sorting: SortingState = [
    { id: view.sort.column, desc: view.sort.desc },
  ];
  const onSortingChange: OnChangeFn<SortingState> = (updater) => {
    const [first] = apply(updater, sorting);
    const column = SortColumn.safeParse(first?.id);
    change({
      sort: column.success
        ? { column: column.data, desc: first!.desc }
        : { column: "foundAt", desc: true },
    });
  };
  const pagination = { pageIndex: view.page, pageSize: view.pageSize };
  const columnVisibility = Object.fromEntries(hidden.map((id) => [id, false]));

  const table = useAppTable({
    columns,
    data: rows,
    rowCount: total,
    getRowId: (row) => String(row.jobNum),
    state: { sorting, pagination, columnVisibility },
    onSortingChange,
    onPaginationChange: (updater) => {
      const next = apply(updater, pagination);
      ChangeJobAdsView({
        ...view,
        page: next.pageSize === view.pageSize ? next.pageIndex : 0,
        pageSize: next.pageSize,
      });
    },
    onColumnVisibilityChange: (updater) => {
      const next = apply(updater, columnVisibility);
      ChangeColumnVisibility({
        hidden: Object.keys(next).filter((id) => next[id] === false),
      });
    },
  });

  const optionsOf = (
    facet: Facet,
    values: readonly string[],
    label: (value: string) => string,
  ): FacetOption[] =>
    values.map((value) => ({
      value,
      label: label(value),
      count: facets[facet][value] ?? 0,
    }));
  const listedOf = (facet: "country" | "source") => [
    ...new Set([...Object.keys(facets[facet]), ...(view[facet] ?? [])]),
  ];
  const countries = listedOf("country").toSorted((one, other) =>
    countryOf(one).localeCompare(countryOf(other)),
  );
  const sources = listedOf("source").toSorted();
  const experiences = [
    ...new Set([
      ...Object.keys(facets.experience).map(Number),
      ...(view.experience ?? []),
    ]),
  ]
    .toSorted((one, other) => one - other)
    .map(String);

  return (
    <table.AppTable>
      <div className="flex min-h-0 flex-col gap-3">
        <div
          role="toolbar"
          aria-label="Job ads"
          className="flex flex-wrap items-center gap-2"
        >
          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label="Search job ads"
              placeholder="Search job ads…"
              className="h-8 pl-8"
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </div>
          <DataTableFacetedFilter
            title="Status"
            options={optionsOf(
              "status",
              JobStatus.options,
              (value) => STATUS_LABEL[value as JobStatus],
            )}
            value={view.status ?? []}
            onValueChange={(status) =>
              change({ status: JobStatus.array().parse(status) })
            }
          />
          <DataTableFacetedFilter
            title="Remote"
            options={optionsOf(
              "remote",
              Remote.options,
              (value) => REMOTE_LABEL[value as Remote],
            )}
            value={view.remote ?? []}
            onValueChange={(remote) =>
              change({ remote: Remote.array().parse(remote) })
            }
          />
          <DataTableFacetedFilter
            title="Country"
            options={optionsOf("country", countries, countryOf)}
            value={view.country ?? []}
            onValueChange={(country) => change({ country })}
          />
          <DataTableFacetedFilter
            title="Seniority"
            options={optionsOf(
              "seniority",
              Seniority.options,
              (value) => SENIORITY_LABEL[value as Seniority],
            )}
            value={view.seniority ?? []}
            onValueChange={(seniority) =>
              change({ seniority: Seniority.array().parse(seniority) })
            }
          />
          <DataTableFacetedFilter
            title="Experience"
            options={optionsOf("experience", experiences, (value) =>
              experienceOf(Number(value)),
            )}
            value={(view.experience ?? []).map(String)}
            onValueChange={(experience) =>
              change({ experience: experience.map(Number) })
            }
          />
          <DataTableFacetedFilter
            title="Source"
            options={optionsOf("source", sources, (value) => value)}
            value={view.source ?? []}
            onValueChange={(source) => change({ source })}
          />
          <label className="flex items-center gap-2 text-sm">
            <Checkbox
              checked={view.duplicates}
              onCheckedChange={(duplicates) => change({ duplicates })}
            />
            Duplicates
          </label>
          <table.ViewOptions />
        </div>
        <div className="min-h-0 overflow-auto rounded-md border">
          <Table>
            <TableHeader>
              {table.getHeaderGroups().map((group) => (
                <TableRow key={group.id} className="flex">
                  {group.headers.map((header) => (
                    <table.AppHeader header={header} key={header.id}>
                      {(cell) => (
                        <TableHead className="flex flex-1 items-center [contain:inline-size]">
                          {cell.isPlaceholder ? null : <cell.FlexRender />}
                        </TableHead>
                      )}
                    </table.AppHeader>
                  ))}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {table.getRowModel().rows.length === 0 ? (
                <TableRow className="flex">
                  <TableCell className="flex-1 text-center text-muted-foreground">
                    No job ads.
                  </TableCell>
                </TableRow>
              ) : (
                table.getRowModel().rows.map((row) => {
                  const { jobNum, summary } = row.original;
                  const open = () => OpenJob({ jobNum });
                  return (
                    <Fragment key={row.id}>
                      <TableRow
                        className="flex cursor-pointer border-b-0 [&:has(+tr:hover)]:bg-muted/50"
                        onClick={open}
                      >
                        {row.getVisibleCells().map((cell) => (
                          <table.AppCell cell={cell} key={cell.id}>
                            {(shown) => (
                              <TableCell className="flex flex-1 items-center truncate [contain:inline-size]">
                                <shown.FlexRender />
                              </TableCell>
                            )}
                          </table.AppCell>
                        ))}
                      </TableRow>
                      <TableRow
                        className="flex cursor-pointer [tr:hover+&]:bg-muted/50"
                        onClick={open}
                      >
                        <TableCell
                          colSpan={row.getVisibleCells().length}
                          aria-label={`Summary of job #${jobNum}`}
                          className="block flex-1 truncate pt-0 text-muted-foreground [contain:inline-size]"
                        >
                          {summary}
                        </TableCell>
                      </TableRow>
                    </Fragment>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
        <table.Pagination />
      </div>
    </table.AppTable>
  );
}

export function JobsPage() {
  const view = useStore((state) => state.view);
  const changes = useStore((state) => state.changes);
  const { LoadJobAds } = useCommands();
  useEffect(() => {
    LoadJobAds(view);
  }, [LoadJobAds, view, changes]);
  return (
    <div className="flex h-full flex-col gap-3 p-4">
      <h2 className="text-base leading-7 font-semibold">Jobs</h2>
      <JobTable />
    </div>
  );
}
