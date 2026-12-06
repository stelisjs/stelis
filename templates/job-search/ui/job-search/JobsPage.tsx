import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import { attentionOf } from "stelisjs/events";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  JobStatus,
  Remote,
  Seniority,
  type JobAdRow,
  type JobAdsPage,
  type JobAdsView,
  type SortColumn,
} from "../../events/schema.ts";
import { workflowOf } from "../../projections/jobSearch.ts";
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./components/ui/select.tsx";
import { cn } from "./lib/utils.ts";
import { useCommands, useStore } from "./store.ts";
import {
  countryOf,
  dayMonthOf,
  daysAgo,
  experienceOf,
  locationOf,
  recruiterOf,
  REMOTE_LABEL,
  roleOf,
  salaryOf,
  SENIORITY_LABEL,
  STATUS_LABEL,
} from "./view.ts";

const TEXT_DELAY = 300;

const FOLDED_OPTIONS = 6;

const FILTERS = [
  "text",
  "status",
  "remote",
  "country",
  "seniority",
  "experience",
  "source",
] as const;

const SORTS: { label: string; column: SortColumn; desc: boolean }[] = [
  { label: "Newest found", column: "foundAt", desc: true },
  { label: "Recently posted", column: "postedAt", desc: true },
  { label: "Apply by soonest", column: "applyBy", desc: false },
  { label: "Highest salary", column: "salary", desc: true },
  { label: "Most senior", column: "seniority", desc: true },
  { label: "Company", column: "company", desc: false },
];

const sortKey = ({ column, desc }: JobAdsView["sort"]) =>
  `${column}:${desc ? "desc" : "asc"}`;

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
      <DropdownMenuContent align="end">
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

function Category({
  label,
  children,
  detail,
}: {
  label: string;
  children: ReactNode;
  detail?: string;
}) {
  return (
    <div className="grid min-w-0 content-start gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="min-w-0">{children}</dd>
      {detail === undefined ? null : (
        <dd className="truncate text-xs text-muted-foreground">{detail}</dd>
      )}
    </div>
  );
}

const NotStated = () => <span className="text-muted-foreground">—</span>;

function JobCard({ row }: { row: JobAdRow }) {
  const { OpenJob } = useCommands();
  const needsYou = useStore(
    (state) =>
      attentionOf(workflowOf(state, { jobNum: row.jobNum })).length > 0,
  );
  const open = () => OpenJob({ jobNum: row.jobNum });
  const recruiter = recruiterOf(row);
  const location = locationOf(row);
  const role = [roleOf(row), experienceOf(row.experience)]
    .filter(Boolean)
    .join(", ");
  const salary = salaryOf(row.salary);
  const when = [
    `Found ${dayMonthOf(row.foundAt)}`,
    row.postedAt === undefined ? "" : `posted ${daysAgo(row.postedAt)}`,
    row.applyBy === undefined ? "" : `apply by ${dayMonthOf(row.applyBy)}`,
    row.source,
    row.searchNum === undefined ? "" : `search #${row.searchNum}`,
    row.duplicateOf === undefined ? "" : `duplicate of #${row.duplicateOf}`,
  ].filter(Boolean);
  return (
    <li>
      <article
        aria-label={row.title}
        className={cn(
          "grid cursor-pointer gap-3 rounded-lg border px-4 py-3 transition-colors hover:border-foreground/20 hover:bg-foreground/[0.02]",
          needsYou && "border-attention/40",
        )}
        onClick={open}
      >
        <header className="flex items-start gap-3">
          <div className="grid min-w-0 flex-1 gap-0.5">
            <h3 className="flex min-w-0 items-baseline gap-2">
              <button
                type="button"
                className="truncate text-left font-semibold outline-none hover:underline focus-visible:underline"
                onClick={(event) => {
                  event.stopPropagation();
                  open();
                }}
              >
                {row.title}
              </button>
              {needsYou && (
                <span className="shrink-0 text-xs font-medium text-attention">
                  Needs you
                </span>
              )}
            </h3>
            <p className="truncate text-sm">
              {row.company}
              {recruiter === undefined ? null : (
                <span className="text-muted-foreground"> {recruiter}</span>
              )}
            </p>
          </div>
          <StatusMenu row={row} />
        </header>
        <p className="line-clamp-2 text-sm text-muted-foreground">
          {row.summary}
        </p>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm @3xl:grid-cols-[1fr_1fr_1fr_1.4fr]">
          <Category
            label="Location"
            {...(row.eligibility === undefined
              ? {}
              : { detail: row.eligibility })}
          >
            {location || <NotStated />}
          </Category>
          <Category label="Role">{role || <NotStated />}</Category>
          <Category label="Salary">{salary || <NotStated />}</Category>
          <Category label="Stack">
            {row.stack.length === 0 ? (
              <NotStated />
            ) : (
              <span className="flex flex-wrap gap-1">
                {row.stack.map((technology) => (
                  <Badge key={technology} variant="outline">
                    {technology}
                  </Badge>
                ))}
              </span>
            )}
          </Category>
        </dl>
        <footer className="text-xs text-muted-foreground">
          {when.join(" · ")}
        </footer>
      </article>
    </li>
  );
}

interface Option {
  value: string;
  label: string;
  count: number;
}

function FilterGroup({
  title,
  options,
  value,
  onValueChange,
}: {
  title: string;
  options: Option[];
  value: readonly string[];
  onValueChange: (value: string[]) => void;
}) {
  const [unfolded, setUnfolded] = useState(false);
  const folds = options.length > FOLDED_OPTIONS;
  const shown =
    folds && !unfolded
      ? options.filter(
          (option, index) =>
            index < FOLDED_OPTIONS || value.includes(option.value),
        )
      : options;
  return (
    <fieldset className="grid gap-0.5">
      <legend className="mb-1.5 text-xs font-medium text-muted-foreground">
        {title}
      </legend>
      {shown.map((option) => {
        const checked = value.includes(option.value);
        return (
          <label
            key={option.value}
            className={cn(
              "-mx-1.5 flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-sm hover:bg-foreground/5",
              option.count === 0 && !checked && "text-muted-foreground",
            )}
          >
            <Checkbox
              checked={checked}
              onCheckedChange={(next) =>
                onValueChange(
                  next
                    ? [...value, option.value]
                    : value.filter((each) => each !== option.value),
                )
              }
            />
            <span className="min-w-0 flex-1 truncate">{option.label}</span>
            <span
              className="text-xs text-muted-foreground tabular-nums"
              aria-label={`${option.count} ${option.label}`}
            >
              {option.count}
            </span>
          </label>
        );
      })}
      {folds && (
        <button
          type="button"
          className="mt-0.5 justify-self-start text-xs text-muted-foreground hover:text-foreground"
          onClick={() => setUnfolded(!unfolded)}
        >
          {unfolded
            ? "Show less"
            : `Show ${options.length - shown.length} more`}
        </button>
      )}
    </fieldset>
  );
}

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

function Filters() {
  const view = useStore((state) => state.view);
  const facets = useStore((state) => state.listed.facets);
  const { ChangeJobAdsView } = useCommands();
  const change = (patch: Partial<JobAdsView>) =>
    ChangeJobAdsView({ ...view, page: 0, ...patch });
  const [text, setText] = useDelayed(view.text ?? "", (settled) =>
    change({ text: settled.trim() || undefined }),
  );

  const optionsOf = (
    facet: Facet,
    values: readonly string[],
    label: (value: string) => string,
  ): Option[] =>
    values.map((value) => ({
      value,
      label: label(value),
      count: facets[facet][value] ?? 0,
    }));
  const byCount = (
    facet: "country" | "source",
    label: (value: string) => string,
  ) =>
    optionsOf(
      facet,
      [...new Set([...Object.keys(facets[facet]), ...(view[facet] ?? [])])],
      label,
    ).toSorted(
      (one, other) =>
        other.count - one.count || one.label.localeCompare(other.label),
    );
  const listedEnum = <Value extends string>(
    facet: Facet,
    values: readonly Value[],
    chosen: readonly string[] | undefined,
  ) =>
    values.filter(
      (value) =>
        value !== "unknown" ||
        (facets[facet][value] ?? 0) > 0 ||
        chosen?.includes(value),
    );
  const experiences = [
    ...new Set([
      ...Object.keys(facets.experience).map(Number),
      ...(view.experience ?? []),
    ]),
  ]
    .toSorted((one, other) => one - other)
    .map(String);
  const {
    text: _text,
    status: _status,
    remote: _remote,
    country: _country,
    seniority: _seniority,
    experience: _experience,
    source: _source,
    ...unfiltered
  } = view;
  const cleared = { ...unfiltered, duplicates: false, page: 0 };
  const filtered =
    view.duplicates ||
    FILTERS.some((filter) => (view[filter]?.length ?? 0) > 0);

  return (
    <aside
      aria-label="Filters"
      className="sticky top-0 flex max-h-[calc(100dvh-1rem)] w-60 shrink-0 flex-col gap-5 self-start overflow-y-auto py-4 pr-1"
    >
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          aria-label="Search job ads"
          placeholder="Search job ads…"
          className="h-8 pl-8"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </div>
      <FilterGroup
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
      <FilterGroup
        title="Remote"
        options={optionsOf(
          "remote",
          listedEnum("remote", Remote.options, view.remote),
          (value) => REMOTE_LABEL[value as Remote],
        )}
        value={view.remote ?? []}
        onValueChange={(remote) =>
          change({ remote: Remote.array().parse(remote) })
        }
      />
      <FilterGroup
        title="Seniority"
        options={optionsOf(
          "seniority",
          listedEnum("seniority", Seniority.options, view.seniority),
          (value) => SENIORITY_LABEL[value as Seniority],
        )}
        value={view.seniority ?? []}
        onValueChange={(seniority) =>
          change({ seniority: Seniority.array().parse(seniority) })
        }
      />
      {experiences.length === 0 ? null : (
        <FilterGroup
          title="Experience"
          options={optionsOf("experience", experiences, (value) =>
            experienceOf(Number(value)),
          )}
          value={(view.experience ?? []).map(String)}
          onValueChange={(experience) =>
            change({ experience: experience.map(Number) })
          }
        />
      )}
      <FilterGroup
        title="Country"
        options={byCount("country", countryOf)}
        value={view.country ?? []}
        onValueChange={(country) => change({ country })}
      />
      <FilterGroup
        title="Source"
        options={byCount("source", (value) => value)}
        value={view.source ?? []}
        onValueChange={(source) => change({ source })}
      />
      <label className="flex cursor-pointer items-center gap-2 text-sm">
        <Checkbox
          checked={view.duplicates}
          onCheckedChange={(duplicates) => change({ duplicates })}
        />
        Show duplicates
      </label>
      {filtered && (
        <Button
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => ChangeJobAdsView(cleared)}
        >
          Clear filters
        </Button>
      )}
    </aside>
  );
}

function SortMenu() {
  const view = useStore((state) => state.view);
  const { ChangeJobAdsView } = useCommands();
  const items = SORTS.map(({ label, ...sort }) => ({
    label,
    value: sortKey(sort),
  }));
  return (
    <Select
      items={items}
      value={sortKey(view.sort)}
      onValueChange={(key) => {
        const chosen = SORTS.find((sort) => sortKey(sort) === key);
        if (chosen !== undefined) {
          ChangeJobAdsView({
            ...view,
            page: 0,
            sort: { column: chosen.column, desc: chosen.desc },
          });
        }
      }}
    >
      <SelectTrigger aria-label="Sort job ads" className="h-8 text-sm">
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end" alignItemWithTrigger={false}>
        {items.map(({ label, value }) => (
          <SelectItem key={value} value={value}>
            {label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function Paging() {
  const view = useStore((state) => state.view);
  const total = useStore((state) => state.listed.total);
  const { ChangeJobAdsView } = useCommands();
  const first = view.page * view.pageSize;
  const last = Math.min(total, first + view.pageSize);
  if (total <= view.pageSize && view.page === 0) {
    return null;
  }
  return (
    <nav
      aria-label="Pages"
      className="flex items-center justify-end gap-2 pb-5 text-sm text-muted-foreground"
    >
      <span aria-label="Page">
        {(first + 1).toLocaleString()}–{last.toLocaleString()} of{" "}
        {total.toLocaleString()}
      </span>
      <Button
        aria-label="Previous page"
        variant="ghost"
        size="icon"
        className="size-8"
        disabled={view.page === 0}
        onClick={() => ChangeJobAdsView({ ...view, page: view.page - 1 })}
      >
        <ChevronLeft />
      </Button>
      <Button
        aria-label="Next page"
        variant="ghost"
        size="icon"
        className="size-8"
        disabled={last >= total}
        onClick={() => ChangeJobAdsView({ ...view, page: view.page + 1 })}
      >
        <ChevronRight />
      </Button>
    </nav>
  );
}

export function JobList() {
  const { rows, total } = useStore((state) => state.listed);
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-6xl gap-8 px-6">
        <Filters />
        <section aria-label="Job ads" className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-10 flex items-center gap-3 bg-card pt-4 pb-3">
            <h2 className="text-base leading-7 font-semibold">Jobs</h2>
            <span className="flex-1 text-sm text-muted-foreground">
              {total.toLocaleString()} job {total === 1 ? "ad" : "ads"}
            </span>
            <SortMenu />
          </header>
          {rows.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              No job ads.
            </p>
          ) : (
            <ul className="@container grid gap-3 pb-5">
              {rows.map((row) => (
                <JobCard key={row.jobNum} row={row} />
              ))}
            </ul>
          )}
          <Paging />
        </section>
      </div>
    </div>
  );
}

export function JobsPage() {
  const view = useStore((state) => state.view);
  const changes = useStore((state) => state.changes);
  const { LoadJobAds } = useCommands();
  useEffect(() => {
    LoadJobAds(view);
  }, [LoadJobAds, view, changes]);
  return <JobList />;
}
