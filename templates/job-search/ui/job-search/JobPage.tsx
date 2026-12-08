import { Tabs } from "@base-ui/react/tabs";
import {
  ArrowLeftIcon,
  AwardIcon,
  BanknoteIcon,
  BriefcaseIcon,
  Building2Icon,
  CalendarClockIcon,
  CalendarIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CodeIcon,
  FlagIcon,
  LinkIcon,
  MapPinIcon,
  StarIcon,
} from "lucide-react";
import { useEffect, type ComponentType } from "react";
import {
  JOB_WORKFLOW,
  type JobAd,
  type JobFile,
  type JobStatus,
  type JobTab,
} from "../../events/schema.ts";
import { runningSteps, type WorkflowRun } from "stelisjs/events";
import { workflowOf } from "../../projections/jobSearch.ts";
import { Button } from "./components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./components/ui/dropdown-menu.tsx";
import { Files } from "./Files.tsx";
import { Markdown } from "./Markdown.tsx";
import { useCommands, useStore } from "./store.ts";
import { WorkflowBar } from "./WorkflowBar.tsx";
import {
  factsOf,
  STATUS_LABEL,
  ANSWERS,
  unansweredIn,
  type Fact,
} from "./view.ts";

const FACT_ICON: Record<
  Fact["label"],
  ComponentType<{ className?: string }>
> = {
  Status: FlagIcon,
  Company: Building2Icon,
  Sources: LinkIcon,
  Location: MapPinIcon,
  Salary: BanknoteIcon,
  Role: BriefcaseIcon,
  Experience: AwardIcon,
  Posted: CalendarIcon,
  "Apply by": CalendarClockIcon,
  Stack: CodeIcon,
};

export function StatusPicker({
  jobNum,
  status,
}: {
  jobNum: number;
  status: JobStatus;
}) {
  const { SetJobAdStatus } = useCommands();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            aria-label={`Status of job #${jobNum}`}
            className="-mx-1 inline-flex items-center gap-1 rounded-md px-1 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50"
          />
        }
      >
        {STATUS_LABEL[status]}
        <ChevronDownIcon className="size-3.5 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {(Object.keys(STATUS_LABEL) as JobStatus[]).map((each) => (
          <DropdownMenuItem
            key={each}
            onClick={() => SetJobAdStatus({ jobNum, status: each })}
          >
            {STATUS_LABEL[each]}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function FactValue({ ad, fact }: { ad: JobAd; fact: Fact }) {
  if (fact.label === "Status") {
    return <StatusPicker jobNum={ad.jobNum} status={ad.status} />;
  }
  if (fact.links !== undefined) {
    return fact.links.map(({ text, url }, at) => (
      <span key={url}>
        {at > 0 && ", "}
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="hover:underline"
        >
          {text}
        </a>
      </span>
    ));
  }
  return (
    <>
      {fact.value}
      {fact.muted !== undefined && (
        <span className="text-muted-foreground"> {fact.muted}</span>
      )}
    </>
  );
}

function Facts({ ad }: { ad: JobAd }) {
  return (
    <dl aria-label="Facts" className="grid gap-5">
      {factsOf(ad).map((fact) => {
        const Icon = FACT_ICON[fact.label];
        return (
          <div key={fact.label} className="flex gap-3">
            <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <dt className="sr-only">{fact.label}</dt>
            <dd className="grid gap-1 leading-relaxed">
              <span>
                <FactValue ad={ad} fact={fact} />
              </span>
              {fact.detail !== undefined && <span>{fact.detail}</span>}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function InterestToggle({ ad }: { ad: JobAd }) {
  const { SetJobAdInterest } = useCommands();
  return (
    <Button
      variant={ad.interested ? "default" : "outline"}
      aria-pressed={ad.interested}
      onClick={() =>
        SetJobAdInterest({ jobNum: ad.jobNum, interested: !ad.interested })
      }
    >
      <StarIcon className={ad.interested ? "fill-current" : undefined} />
      Interested
    </Button>
  );
}

function JobNav({ jobNum }: { jobNum: number }) {
  const rows = useStore((state) => state.listed.rows);
  const { OpenJob, OpenJobs } = useCommands();
  const at = rows.findIndex((row) => row.jobNum === jobNum);
  const previous = rows[at - 1];
  const next = rows[at + 1];
  return (
    <div className="flex items-center gap-1">
      <Button
        variant="ghost"
        className="-ml-2"
        render={<a href="/" />}
        nativeButton={false}
        onClick={(event) => {
          event.preventDefault();
          OpenJobs();
        }}
      >
        <ArrowLeftIcon />
        Jobs
      </Button>
      {at !== -1 && (
        <>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Previous job"
            disabled={previous === undefined}
            onClick={() => previous && OpenJob({ jobNum: previous.jobNum })}
          >
            <ChevronLeftIcon />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Next job"
            disabled={next === undefined}
            onClick={() => next && OpenJob({ jobNum: next.jobNum })}
          >
            <ChevronRightIcon />
          </Button>
        </>
      )}
    </div>
  );
}

const MAIN_TAB =
  "flex h-9 items-center gap-1.5 rounded-sm text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 data-[active]:font-medium data-[active]:text-foreground";

const stepsKey = (run: WorkflowRun | undefined) =>
  run?.steps
    .map(({ stepId, status, waiting }) => `${stepId}:${status}:${waiting}`)
    .join("|") ?? "";

function useJobFiles(jobNum: number, run: WorkflowRun | undefined) {
  const files = useStore((state) => state.files[jobNum]) ?? [];
  const contents = useStore((state) => state.contents[jobNum]);
  const route = useStore((state) => state.file);
  const { LoadJobFiles, LoadJobFile } = useCommands();
  const steps = stepsKey(run);
  useEffect(() => {
    LoadJobFiles({ jobNum });
  }, [LoadJobFiles, jobNum, steps]);
  const stale = [route, ANSWERS].filter((path) => {
    const listed = files.find((file) => file.path === path);
    return (
      listed !== undefined &&
      contents?.[listed.path]?.modifiedAt !== listed.modifiedAt
    );
  });
  const staleKey = stale
    .map(
      (path) =>
        `${path}@${files.find((file) => file.path === path)?.modifiedAt}`,
    )
    .join("|");
  useEffect(() => {
    for (const path of stale) {
      if (path !== undefined) {
        LoadJobFile({ jobNum, path });
      }
    }
  }, [LoadJobFile, jobNum, staleKey]);
  return files;
}

function decorationsOf(
  run: WorkflowRun | undefined,
  files: JobFile[],
  unanswered: number,
): Record<string, string> {
  const [working] = runningSteps(run).filter(({ waiting }) => !waiting);
  const since = working?.startedAt;
  return Object.fromEntries(
    files.flatMap(({ path, modifiedAt }) => {
      if (since !== undefined && modifiedAt > since) {
        return [[path, "writing"]];
      }
      return path === ANSWERS && unanswered > 0
        ? [[path, `${unanswered} to answer`]]
        : [];
    }),
  );
}

export function JobPage({ jobNum }: { jobNum: number }) {
  const ad = useStore((state) => state.ads[jobNum]);
  const run = useStore((state) => workflowOf(state, { jobNum }));
  const changes = useStore((state) => state.changes);
  const tab = useStore((state) => state.tab) ?? "overview";
  const selected = useStore((state) => state.file);
  const opened = useStore((state) => state.opened[jobNum]);
  const unanswered = useStore((state) => unansweredIn(state, jobNum));
  const { LoadJob, OpenJobTab, StartApplication } = useCommands();
  const steps = run?.steps.length ?? 0;
  useEffect(() => {
    LoadJob({ jobNum });
  }, [LoadJob, jobNum, changes, steps]);
  const files = useJobFiles(jobNum, run);
  if (ad === undefined) {
    return <p className="p-5 text-muted-foreground">Loading job #{jobNum}…</p>;
  }
  const fresh = files
    .filter(({ path, modifiedAt }) => opened?.[path] !== modifiedAt)
    .map(({ path }) => path);
  return (
    <div className="flex h-full min-h-0">
      <div className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto grid max-w-[52rem] content-start gap-5 px-6 pt-4 pb-24">
          <JobNav jobNum={jobNum} />
          <div className="flex items-start justify-between gap-4">
            <h2 className="text-xl leading-7 font-semibold tracking-tight">
              {ad.title}{" "}
              <span className="font-normal text-muted-foreground">
                #{ad.jobNum}
              </span>
            </h2>
            <InterestToggle ad={ad} />
          </div>
          <WorkflowBar
            workflow={JOB_WORKFLOW}
            run={run}
            onContinue={(from) => StartApplication({ jobNum, from })}
          />
          <Tabs.Root
            value={tab}
            onValueChange={(value) =>
              OpenJobTab({ jobNum, tab: value as JobTab })
            }
            className="grid gap-5"
          >
            <Tabs.List
              aria-label="Job"
              className="relative flex gap-6 border-b"
            >
              <Tabs.Tab value="overview" className={MAIN_TAB}>
                Overview
              </Tabs.Tab>
              <Tabs.Tab value="files" className={MAIN_TAB}>
                Files
                {files.length > 0 && (
                  <span className="rounded-full bg-foreground/10 px-1.5 text-xs font-normal tabular-nums">
                    {files.length}
                  </span>
                )}
                {fresh.length > 0 && (
                  <span
                    role="img"
                    aria-label="New files"
                    className="size-2 rounded-full bg-attention"
                  />
                )}
              </Tabs.Tab>
              <Tabs.Indicator className="absolute bottom-[-1px] left-0 h-0.5 w-(--active-tab-width) translate-x-(--active-tab-left) rounded-full bg-foreground transition-all duration-200" />
            </Tabs.List>
            <Tabs.Panel
              value="overview"
              className="grid grid-cols-[18rem_minmax(0,1fr)] items-start gap-8 outline-none"
            >
              <div className="pt-1">
                <Facts ad={ad} />
              </div>
              <section aria-label="Job ad" className="pt-1">
                <Markdown text={ad.description} />
              </section>
            </Tabs.Panel>
            <Tabs.Panel value="files" className="outline-none">
              <Files
                jobNum={jobNum}
                files={files}
                fresh={fresh}
                decorations={decorationsOf(run, files, unanswered)}
                selected={selected}
              />
            </Tabs.Panel>
          </Tabs.Root>
        </div>
      </div>
    </div>
  );
}
