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
  PlayIcon,
} from "lucide-react";
import { useEffect, type ComponentType } from "react";
import {
  ChatConversation,
  SendChannelMessage,
  useStelisClient,
} from "stelisjs/react";
import { OpenJobThread } from "../../commands/commands.ts";
import {
  JOB_RESEARCHER,
  JOBS_CHANNEL,
  type JobAd,
  type JobFile,
  type JobStatus,
  type JobTab,
} from "../../events/schema.ts";
import { currentStep, type WorkflowRun } from "stelisjs/events";
import { workflowOf, type Job } from "../../projections/jobSearch.ts";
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
import { entryRenderer, JOB_BOTS, Members, statusRenderer } from "./Thread.tsx";
import {
  factsOf,
  STATUS_LABEL,
  textOf,
  unansweredOf,
  type Fact,
} from "./view.ts";
import { ANSWERS, Workflow } from "./Workflow.tsx";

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

const EMPTY_THREAD = (
  <span className="grid gap-1 pt-6 text-center font-sans text-sm text-foreground">
    <span className="font-medium">Nothing here yet</span>
    <span className="text-muted-foreground">
      Ask about this job, or press{" "}
      <PlayIcon
        role="img"
        aria-label="play"
        className="inline size-3.5 align-[-0.15em] text-foreground"
      />{" "}
      to start the workflow.
    </span>
  </span>
);

function Activity({
  jobNum,
  job,
  run,
  unanswered,
}: {
  jobNum: number;
  job: Job | undefined;
  run: WorkflowRun | undefined;
  unanswered: number;
}) {
  const scenarios = useStore((state) => state.scenarios);
  const skipped = useStore((state) => state.skipped[jobNum]);
  const { StartWorkflow, StopWorkflow, ToggleScenario } = useCommands();
  const client = useStelisClient();
  const thread = job?.thread;
  const openThread = async (content: string) => {
    const outcome = await client.send(OpenJobThread.create({ jobNum }));
    if (outcome.status !== "done") {
      throw new Error(outcome.reason ?? `Job #${jobNum} has no thread.`);
    }
    const opened = outcome.result as { channelId: string; threadId: string };
    await client.send(SendChannelMessage.create({ ...opened, content }));
  };
  return (
    <aside
      aria-label="Activity"
      className="flex w-[28rem] shrink-0 flex-col border-l bg-timeline"
    >
      <header className="flex h-12 shrink-0 items-center justify-between border-b pr-3 pl-4">
        <h3 className="text-sm font-semibold">Activity</h3>
        <Members
          title="In this thread"
          bots={JOB_BOTS}
          hint="Mention a bot to ask it about this job."
        />
      </header>
      <div className="min-h-0 flex-1">
        <ChatConversation
          bot={JOB_RESEARCHER}
          channelId={JOBS_CHANNEL}
          {...(thread === undefined
            ? { onSend: openThread }
            : { threadId: thread.threadId })}
          emptyMessage={EMPTY_THREAD}
          labels={{ threadMessage: "Ask about this job" }}
          renderEntry={entryRenderer(run, scenarios)}
          renderStatus={statusRenderer(JOB_RESEARCHER)}
          footer={
            <Workflow
              run={run}
              scenarios={scenarios}
              skipped={skipped}
              unanswered={unanswered}
              onStart={(only) => StartWorkflow({ jobNum, scenarios: only })}
              onStop={() => StopWorkflow({ jobNum })}
              onToggle={(scenario) => ToggleScenario({ jobNum, scenario })}
            />
          }
        />
      </div>
    </aside>
  );
}

const stepsKey = (run: WorkflowRun | undefined) =>
  run?.steps.map(({ stepId, status }) => `${stepId}:${status}`).join("|") ?? "";

function useJobFiles(jobNum: number, run: WorkflowRun | undefined) {
  const files = useStore((state) => state.files[jobNum]) ?? [];
  const contents = useStore((state) => state.contents[jobNum]);
  const route = useStore((state) => state.file);
  const heard = useStore((state) => state.botMessages[jobNum] ?? 0);
  const { LoadJobFiles, LoadJobFile } = useCommands();
  const steps = stepsKey(run);
  useEffect(() => {
    LoadJobFiles({ jobNum });
  }, [LoadJobFiles, jobNum, steps, heard]);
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
  const running = currentStep(run);
  const since = running?.status === "running" ? running.startedAt : undefined;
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
  const job = useStore((state) => state.jobs[jobNum]);
  const run = useStore((state) => workflowOf(state, state.jobs[jobNum]));
  const changes = useStore((state) => state.changes);
  const tab = useStore((state) => state.tab) ?? "overview";
  const selected = useStore((state) => state.file);
  const opened = useStore((state) => state.opened[jobNum]);
  const answers = useStore((state) => state.contents[jobNum]?.[ANSWERS]);
  const { LoadJob, OpenJobTab } = useCommands();
  const steps = run?.steps.length ?? 0;
  useEffect(() => {
    LoadJob({ jobNum });
  }, [LoadJob, jobNum, changes, steps]);
  const files = useJobFiles(jobNum, run);
  if (ad === undefined) {
    return <p className="p-5 text-muted-foreground">Loading job #{jobNum}…</p>;
  }
  const listed = files.find(({ path }) => path === ANSWERS);
  const unanswered =
    listed === undefined ? 0 : unansweredOf(answers && textOf(answers.content));
  const fresh = files
    .filter(({ path, modifiedAt }) => opened?.[path] !== modifiedAt)
    .map(({ path }) => path);
  return (
    <div className="flex h-full min-h-0">
      <div className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto grid max-w-[52rem] content-start gap-5 px-6 pt-4 pb-24">
          <JobNav jobNum={jobNum} />
          <h2 className="text-xl leading-7 font-semibold tracking-tight">
            {ad.title}{" "}
            <span className="font-normal text-muted-foreground">
              #{ad.jobNum}
            </span>
          </h2>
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
      <Activity jobNum={jobNum} job={job} run={run} unanswered={unanswered} />
    </div>
  );
}
