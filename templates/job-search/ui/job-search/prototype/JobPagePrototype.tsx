import { Tabs } from "@base-ui/react/tabs";
import {
  ArrowLeftIcon,
  BanknoteIcon,
  BriefcaseIcon,
  Building2Icon,
  CalendarIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleXIcon,
  CodeIcon,
  CopyIcon,
  DotIcon,
  ClipboardListIcon,
  ExternalLinkIcon,
  FileTextIcon,
  FlagIcon,
  LoaderCircleIcon,
  LockIcon,
  MapPinIcon,
  MessagesSquareIcon,
  PlayIcon,
  SearchIcon,
  SendIcon,
  TextIcon,
  XIcon,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import type { JobStatus } from "../../../events/schema.ts";
import type { WorkflowStep } from "stelisjs/events";
import { labelOf } from "../../../projections/status.ts";
import { Badge } from "../components/ui/badge.tsx";
import { Button } from "../components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.tsx";
import { Trace } from "../components/ui/trace.tsx";
import { cn } from "../lib/utils.ts";
import { Markdown } from "../Markdown.tsx";
import { NavRail } from "../NavRail.tsx";
import { Output } from "../Output.tsx";
import { StepsBox } from "../StepsBox.tsx";
import { StepTrace } from "../StepTrace.tsx";
import { STATUS_LABEL } from "../view.ts";
import "../job-search.css";

type Step = Omit<WorkflowStep, "workflow" | "status"> & {
  status: "running" | "done" | "failed";
};

export const BOT: Record<string, { title: string; avatar: string }> = {
  "job-researcher": {
    title: "Job researcher",
    avatar: new URL("./avatars/musician.svg", import.meta.url).href,
  },
  "cv-tailor": {
    title: "CV tailor",
    avatar: new URL("./avatars/mechanic.svg", import.meta.url).href,
  },
  "application-writer": {
    title: "Application writer",
    avatar: new URL("./avatars/writer.svg", import.meta.url).href,
  },
};

export function BotAvatar({
  bot,
  className,
}: {
  bot: string;
  className?: string;
}) {
  return (
    <img
      src={BOT[bot]?.avatar}
      alt=""
      className={`shrink-0 rounded-full ${className ?? "size-6"}`}
    />
  );
}

export const CV_PDF = new URL("./cv.pdf", import.meta.url).href;
const CV_PATH = "cv/acme-senior-frontend-engineer.pdf";
export const FORM_URL =
  "https://acme.example.com/careers/senior-frontend-engineer";

export type TabId = "overview" | "research" | "cv" | "form";
export type Produces = Exclude<TabId, "overview">;

export interface Note {
  from: "system" | "you" | string;
  text: string;
  tools?: string[];
  working?: boolean;
}

interface Run {
  produces: Produces;
  stages: string[];
  steps: Step[];
  waiting?: boolean;
}

export interface Moment {
  id: string;
  label: string;
  status: JobStatus;
  tab: TabId;
  notes?: boolean;
  cv?: boolean;
  form?: boolean;
  run?: Run;
  thread?: Note[];
  activity?: boolean;
}

export const AD_URL = "https://linkedin.example.com/jobs/42";

export const FACTS: {
  label: string;
  icon: ComponentType<{ className?: string }>;
  value: ReactNode;
  detail?: ReactNode;
}[] = [
  {
    label: "Company",
    icon: Building2Icon,
    value: (
      <>
        Acme{" "}
        <a
          href={AD_URL}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-muted-foreground hover:underline"
        >
          LinkedIn <ExternalLinkIcon className="size-3.5" />
        </a>
      </>
    ),
  },
  {
    label: "Location",
    icon: MapPinIcon,
    value: "Hybrid in Zagreb, Croatia",
    detail: "EU residents",
  },
  { label: "Salary", icon: BanknoteIcon, value: "€70k to €85k a year" },
  { label: "Role", icon: BriefcaseIcon, value: "Senior, full-time" },
  {
    label: "Dates",
    icon: CalendarIcon,
    value: "Posted 3 days ago",
    detail: "Apply by 17 Dec",
  },
  { label: "Stack", icon: CodeIcon, value: "TypeScript, React, Node.js" },
  {
    label: "Summary",
    icon: TextIcon,
    value:
      "React and TypeScript work on the editor in a team of six. Asks for 5+ years and experience with real-time collaboration.",
  },
];

export const NOTES = `## Company

Acme makes a collaborative writing tool for legal teams. About 120 people, Series B in 2025, profitable since last year according to their [engineering blog](https://acme.example.com/blog).

## Team

The editor team is six engineers and a designer. The hiring manager is **Maja Kovač**, who wrote most of the current sync layer.

- Two-week cycles, no on-call for the editor team
- Everything is TypeScript, the backend runs on Node.js

## Product

The editor is built on ProseMirror with a CRDT layer of their own. Their public roadmap names offline editing and track changes as the next two projects.

## Hiring process

1. A 30 minute call with the hiring manager
2. A take-home exercise, about three hours
3. A half day of interviews with the team

## Salary data

The ad states €70k to €85k. Two Glassdoor reports for the same title sit at €78k and €82k.`;

export const DESCRIPTION = `## About the role

We are looking for a Senior Frontend Engineer to join the editor team. You will work on the heart of our product: a collaborative editor that legal teams spend their whole day in.

## What you will do

- Build and maintain features of the editor in React and TypeScript
- Work on the real-time sync layer with the rest of the team
- Review code and mentor less experienced engineers
- Shape the roadmap together with product and design

## What we ask for

- 5+ years of professional experience with frontend development
- Strong TypeScript and React
- Experience with real-time collaboration, CRDTs or operational transforms
- Good written English

## What we offer

- €70,000 to €85,000 a year
- Hybrid work from our Zagreb office, two days a week
- 28 days of holiday`;

export const DUPLICATES = [
  { jobNum: 47, source: "Company site", url: FORM_URL },
  { jobNum: 51, source: "Indeed", url: "https://indeed.example.com/51" },
];

export const QUESTIONS: { question: string; answer?: string }[] = [
  {
    question: "Why do you want to work at Acme?",
    answer:
      "I have spent the last four years building a collaborative editor, and the problems on your roadmap, offline editing and track changes, are the ones I find most interesting. A team of six where everyone touches the sync layer is the size I do my best work in.",
  },
  {
    question: "Describe a project where you worked on real-time collaboration.",
    answer:
      "At Papyrus I led the move of the editor from operational transforms to CRDTs. It took nine months alongside feature work, cut the sync conflicts users reported by 80% and made offline editing possible.",
  },
  {
    question: "How many years have you worked with React and TypeScript?",
    answer: "Nine years with React and seven with TypeScript.",
  },
  {
    question: "Are you legally authorised to work in the EU?",
    answer: "Yes, I am a Croatian citizen.",
  },
  { question: "What are your salary expectations?" },
  {
    question: "When could you start?",
    answer: "Two months after an offer, which is my notice period.",
  },
];

const step = (stage: string, fields: Partial<Step> = {}): Step => ({
  stepId: stage,
  stage,
  status: "done",
  startedAt: "2026-12-01T09:00:00Z",
  lines: [],
  ...fields,
});

const CV_STAGES = ["WriteCv", "Compile", "Commit", "Merge"];

const writeCv = step("WriteCv", {
  bot: "cv-tailor",
  prompt: "write a cv",
  message:
    "Wrote `cv/acme-senior-frontend-engineer.typ`. The summary now leads with the collaborative editor, and the CRDT migration is the first point under Papyrus.",
});

const researchNotes: Note[] = [
  { from: "system", text: "Research started" },
  {
    from: "job-researcher",
    tools: ["GetJobAd", "WebSearch", "WebFetch"],
    text: "Acme's engineering blog has a post on their sync layer by the hiring manager. Reading it and their Glassdoor page now.",
  },
];

const researchedNotes: Note[] = [
  ...researchNotes,
  {
    from: "job-researcher",
    tools: ["SaveJobNotes"],
    text: "Saved the notes. The short version: a profitable company of 120, an editor team of six, and a three step hiring process with a take-home exercise.",
  },
  { from: "system", text: "Research succeeded, no stage follows it" },
];

const tailoringNotes: Note[] = [
  ...researchedNotes,
  { from: "system", text: "Write cv started" },
  {
    from: "cv-tailor",
    tools: ["GetJobAd", "Read", "Edit"],
    text: "Moving the collaborative editor work to the top of the summary.",
    working: true,
  },
];

const approveNotes: Note[] = [
  ...tailoringNotes.slice(0, -1),
  {
    from: "cv-tailor",
    tools: ["GetJobAd", "Read", "Edit"],
    text: "Wrote `cv/acme-senior-frontend-engineer.typ`. The summary now leads with the collaborative editor.",
  },
  { from: "system", text: "Write cv succeeded" },
  { from: "system", text: "Compile succeeded" },
  { from: "system", text: "Commit succeeded, waiting for your approval" },
];

const mergedNotes: Note[] = [
  ...approveNotes,
  { from: "you", text: "Looks good, merging." },
  { from: "system", text: "Merge succeeded" },
];

export const MOMENTS: Moment[] = [
  {
    id: "new",
    label: "A new job",
    status: "new",
    tab: "overview",
    thread: [],
    activity: true,
  },
  {
    id: "researching",
    label: "Research runs",
    status: "shortlisted",
    tab: "research",
    run: {
      produces: "research",
      stages: ["Research"],
      steps: [
        step("Research", {
          status: "running",
          bot: "job-researcher",
          prompt: "research this job and save your notes",
        }),
      ],
    },
    thread: researchNotes,
  },
  {
    id: "researched",
    label: "Notes saved",
    status: "shortlisted",
    tab: "research",
    notes: true,
    thread: researchedNotes,
  },
  {
    id: "tailoring",
    label: "CV tailor runs",
    status: "shortlisted",
    tab: "cv",
    notes: true,
    run: {
      produces: "cv",
      stages: CV_STAGES,
      steps: [{ ...writeCv, status: "running", message: undefined }],
    },
    thread: tailoringNotes,
  },
  {
    id: "approve",
    label: "Waiting for approval",
    status: "shortlisted",
    tab: "cv",
    notes: true,
    run: {
      produces: "cv",
      stages: CV_STAGES,
      waiting: true,
      steps: [
        writeCv,
        step("Compile", {
          lines: [
            {
              id: "compile",
              kind: "command",
              name: "typst compile cv/acme-senior-frontend-engineer.typ",
              status: "done",
              output: "wrote cv/acme-senior-frontend-engineer.pdf",
            },
          ],
        }),
        step("Commit", {
          lines: [
            {
              id: "commit",
              kind: "command",
              name: 'git commit -m "CV for job #42"',
              status: "done",
              output:
                "[job-42 3f9c2ab] CV for job #42\n 2 files changed, 84 insertions(+)",
            },
          ],
        }),
      ],
    },
    thread: approveNotes,
  },
  {
    id: "merged",
    label: "CV merged",
    status: "shortlisted",
    tab: "cv",
    notes: true,
    cv: true,
    thread: mergedNotes,
  },
  {
    id: "form",
    label: "Form prepared",
    status: "shortlisted",
    tab: "form",
    notes: true,
    cv: true,
    form: true,
    thread: [
      ...mergedNotes,
      { from: "system", text: "Prepare form started" },
      {
        from: "application-writer",
        tools: ["GetJobAd", "Read", "WebFetch", "SaveApplicationForm"],
        text: "The form asks six questions. I answered five from `about.md`, the notes and the CV. Salary expectations needs your answer.",
      },
      { from: "system", text: "Prepare form succeeded, no stage follows it" },
    ],
  },
  {
    id: "asking",
    label: "Asking about the job",
    status: "shortlisted",
    tab: "overview",
    notes: true,
    cv: true,
    activity: true,
    thread: [
      ...mergedNotes,
      {
        from: "you",
        text: "@job-researcher is the team in Zagreb, or spread across Europe?",
      },
      {
        from: "job-researcher",
        tools: ["GetJobAd", "WebFetch"],
        text: "Four of the six are in Zagreb, according to their LinkedIn profiles. The other two are in Berlin and Lisbon and come to the office once a quarter.",
      },
      { from: "you", text: "Do they say anything about on-call?" },
      {
        from: "job-researcher",
        text: "The editor team has no on-call. The careers page says the platform team owns incidents, and the hiring manager repeats it in a podcast from March.",
      },
    ],
  },
];

function Mark({ state }: { state: "empty" | "running" | "done" }) {
  if (state === "done") {
    return (
      <CircleCheckIcon
        role="img"
        aria-label="done"
        className="size-3.5 text-done"
      />
    );
  }
  if (state === "running") {
    return (
      <LoaderCircleIcon
        role="img"
        aria-label="running"
        className="size-3.5 animate-spin text-progress"
      />
    );
  }
  return null;
}

function TabLabel({ value, children }: { value: TabId; children: ReactNode }) {
  return (
    <Tabs.Tab
      value={value}
      className="flex h-9 items-center gap-1.5 rounded-sm text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 data-[active]:font-medium data-[active]:text-foreground"
    >
      {children}
    </Tabs.Tab>
  );
}

function EmptyTab({
  title,
  holds,
  action,
}: {
  title: string;
  holds?: string;
  action: ReactNode;
}) {
  return (
    <div className="grid justify-items-center gap-1 rounded-xl border border-dashed px-6 py-10 text-center">
      <h3 className="text-sm font-medium">{title}</h3>
      {holds && <p className="text-muted-foreground">{holds}</p>}
      <div className="mt-3">{action}</div>
    </div>
  );
}

function RunStages({ run, onApprove }: { run: Run; onApprove: () => void }) {
  return (
    <section aria-label="Stages" className="grid gap-3">
      <StepsBox
        stages={run.stages}
        steps={run.steps.map((each) => ({
          ...each,
          workflow: "tailor-cv",
          status: each.status === "done" ? "succeeded" : each.status,
        }))}
      />
      {run.steps.map((each) => {
        const label = labelOf(each.stage);
        const lines =
          each.bot === undefined
            ? each.lines
            : [
                {
                  id: each.stepId,
                  kind: "session" as const,
                  name: each.bot,
                  status: each.status,
                },
              ];
        return (
          <section key={each.stepId} aria-label={label}>
            <Trace>
              {lines.map((line) => (
                <StepTrace key={line.id} stage={label} step={line}>
                  {each.prompt && (
                    <Output text={each.prompt} className="font-sans" />
                  )}
                  {each.message && (
                    <Output
                      text={each.message}
                      className="max-h-none font-sans"
                    />
                  )}
                </StepTrace>
              ))}
            </Trace>
          </section>
        );
      })}
      {run.waiting && (
        <div>
          <Button size="sm" onClick={onApprove}>
            <CheckIcon />
            Approve
          </Button>
        </div>
      )}
    </section>
  );
}

export function Question({
  number,
  question,
  answer,
}: {
  number: number;
  question: string;
  answer?: string;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <li className="grid gap-2 rounded-xl border p-4">
      <div className="flex items-start gap-3">
        <h4 className="min-w-0 flex-1 text-sm font-medium">
          <span className="mr-1.5 text-muted-foreground tabular-nums">
            {number}.
          </span>
          {question}
        </h4>
        {answer === undefined ? (
          <Badge className="bg-attention/10 text-attention">
            Needs your answer
          </Badge>
        ) : (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              void navigator.clipboard.writeText(answer);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            {copied ? <CheckIcon /> : <CopyIcon />}
            {copied ? "Copied" : "Copy"}
          </Button>
        )}
      </div>
      {answer !== undefined && (
        <p className="leading-relaxed whitespace-pre-wrap">{answer}</p>
      )}
    </li>
  );
}

export function ActivityNote({ note }: { note: Note }) {
  if (note.from === "system") {
    return (
      <p className="text-center text-xs text-muted-foreground">{note.text}</p>
    );
  }
  if (note.from === "you") {
    return (
      <p className="max-w-[85%] justify-self-end rounded-2xl border bg-card px-3.5 py-2">
        {note.text}
      </p>
    );
  }
  return (
    <article className="grid gap-2 rounded-2xl border bg-card/60 px-3.5 py-2.5">
      <header className="flex items-center gap-2 text-[0.8125rem]">
        <BotAvatar bot={note.from} />
        <strong className="font-semibold">
          {BOT[note.from]?.title ?? note.from}
        </strong>
        {note.working && <span className="shimmer text-xs">working</span>}
      </header>
      {note.tools && (
        <p className="text-xs text-muted-foreground">
          {note.tools.join(" · ")}
        </p>
      )}
      <Markdown text={note.text} className="leading-normal" />
    </article>
  );
}

export const BOTS = [
  { name: "job-researcher", does: "Finds out about the company, team and pay" },
  { name: "cv-tailor", does: "Writes a CV for this job" },
  { name: "application-writer", does: "Answers the application form" },
];

export interface Suggestion {
  tab: Produces;
  title: string;
  locked: boolean;
}

export function EmptyThread({
  suggestions,
  onStart,
}: {
  suggestions: Suggestion[];
  onStart: (produces: Produces) => void;
}) {
  return (
    <div className="grid gap-6 pt-6">
      <div className="grid gap-1 text-center">
        <h4 className="font-medium">Nothing here yet</h4>
        <p className="text-muted-foreground">
          Ask about this job, or start an action. What the bots do shows up
          here.
        </p>
      </div>
      <ul className="grid gap-3">
        {BOTS.map(({ name, does }) => (
          <li key={name} className="flex items-start gap-3">
            <BotAvatar bot={name} className="size-9" />
            <span className="grid gap-0.5 leading-relaxed">
              <span>
                {BOT[name]?.title}{" "}
                <span className="text-muted-foreground">@{name}</span>
              </span>
              <span className="text-muted-foreground">{does}</span>
            </span>
          </li>
        ))}
      </ul>
      <div className={suggestions.length > 0 ? "grid gap-2" : "hidden"}>
        <h4 className="text-xs text-muted-foreground">Start with</h4>
        {suggestions.map(({ tab, title, locked }) => {
          const { icon: Icon } = ACTION[tab];
          return (
            <button
              key={tab}
              type="button"
              disabled={locked}
              title={locked ? "After deep research" : undefined}
              onClick={() => onStart(tab)}
              className="flex w-fit items-center gap-2 rounded-2xl border bg-card px-3.5 py-2 text-left hover:bg-muted disabled:pointer-events-none disabled:text-muted-foreground"
            >
              <Icon className="size-4 text-muted-foreground" />
              {title}
              {locked ? (
                <LockIcon className="size-3 text-muted-foreground/60" />
              ) : (
                <PlayIcon className="size-3.5 text-muted-foreground" />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Activity({
  thread,
  empty,
  onClose,
}: {
  thread: Note[];
  empty: ReactNode;
  onClose: () => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [thread]);
  return (
    <aside
      aria-label="Activity"
      className="flex w-[28rem] shrink-0 flex-col border-l bg-timeline"
    >
      <header className="flex h-12 shrink-0 items-center justify-between border-b pr-2 pl-4">
        <h3 className="text-sm font-semibold">Activity</h3>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Close activity"
          onClick={onClose}
        >
          <XIcon />
        </Button>
      </header>
      <div
        ref={scroller}
        className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto p-4"
      >
        {thread.length === 0 ? (
          empty
        ) : (
          <>
            <p className="text-center text-xs text-muted-foreground">
              Job #42: Senior Frontend Engineer at Acme
            </p>
            {thread.map((note, at) => (
              <ActivityNote key={at} note={note} />
            ))}
          </>
        )}
      </div>
      <div className="p-3">
        <div className="flex items-center gap-2 rounded-2xl border bg-card py-1.5 pr-1.5 pl-3.5 text-muted-foreground">
          <span className="min-w-0 flex-1 truncate">
            Ask @job-researcher, @cv-tailor or @application-writer about this
            job.
          </span>
          <Button size="icon" aria-label="Send" disabled>
            <SendIcon />
          </Button>
        </div>
      </div>
    </aside>
  );
}

export interface Progress {
  tab: Produces;
  title: string;
  state: "empty" | "running" | "waiting" | "attention" | "done";
  detail: string;
}

export function progressOf(moment: Moment, unanswered: number): Progress[] {
  const { run } = moment;
  const runningOn = (produces: Produces) => run?.produces === produces;
  return [
    {
      tab: "research",
      title: "Deep research",
      ...(runningOn("research")
        ? {
            state: "running",
            detail: "The job researcher is reading the company's blog",
          }
        : moment.notes
          ? { state: "done", detail: "Notes saved today at 09:42" }
          : { state: "empty", detail: "Not researched yet" }),
    } as Progress,
    {
      tab: "cv",
      title: "Tailor CV",
      ...(runningOn("cv")
        ? run?.waiting
          ? {
              state: "waiting",
              detail: "Compiled and committed, waiting for your approval",
            }
          : { state: "running", detail: "The CV tailor is writing the CV" }
        : moment.cv
          ? {
              state: "done",
              detail: "Merged as acme-senior-frontend-engineer.pdf",
            }
          : { state: "empty", detail: "No CV for this job yet" }),
    } as Progress,
    {
      tab: "form",
      title: "Answer form questions",
      ...(moment.form
        ? {
            state: unanswered > 0 ? "attention" : "done",
            detail:
              unanswered > 0
                ? `${QUESTIONS.length - unanswered} of ${QUESTIONS.length} questions answered, ${unanswered} needs your answer`
                : `${QUESTIONS.length} questions answered`,
          }
        : { state: "empty", detail: "Not prepared yet" }),
    } as Progress,
  ];
}

export const ACTION: Record<
  Produces,
  { icon: ComponentType<{ className?: string }>; start: string; again: string }
> = {
  research: {
    icon: SearchIcon,
    start: "Research this job",
    again: "Research again",
  },
  cv: {
    icon: FileTextIcon,
    start: "Tailor the CV",
    again: "Tailor the CV again",
  },
  form: {
    icon: ClipboardListIcon,
    start: "Prepare the form",
    again: "Prepare the form again",
  },
};

export function StatusIcon({
  icon: Icon,
  label,
  className,
}: {
  icon: ComponentType<{ className?: string }>;
  label: string;
  className: string;
}) {
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className="grid size-7 shrink-0 place-items-center"
    >
      <Icon className={cn("size-4", className)} />
    </span>
  );
}

function ActionRow({
  item: { tab, title, state, detail },
  primary,
  busy,
  locked,
  onOpen,
  onStart,
  onApprove,
}: {
  item: Progress;
  primary: Produces;
  busy: boolean;
  locked: boolean;
  onOpen: (tab: TabId) => void;
  onStart: (produces: Produces) => void;
  onApprove: () => void;
}) {
  const { icon: Icon, start, again } = ACTION[tab];
  const finished = state === "done" || state === "attention";
  const play = (
    <Button
      variant="ghost"
      size="icon"
      aria-label={finished ? again : start}
      title={finished ? again : start}
      disabled={busy}
      onClick={() => onStart(tab)}
      className={
        primary === tab && state === "empty"
          ? "text-foreground"
          : "text-muted-foreground"
      }
    >
      <PlayIcon className="size-4" />
    </Button>
  );
  return (
    <div className="group flex h-7 items-center gap-3">
      <Icon
        className={
          locked
            ? "size-4 shrink-0 text-muted-foreground/50"
            : "size-4 shrink-0 text-muted-foreground"
        }
      />
      <button
        type="button"
        title={locked ? "After deep research" : detail}
        onClick={() => onOpen(tab)}
        className={`min-w-0 flex-1 truncate rounded-sm text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 ${locked ? "text-muted-foreground" : ""}`}
      >
        {title}
      </button>
      {locked ? (
        <StatusIcon
          icon={LockIcon}
          label="After deep research"
          className="size-3 text-muted-foreground/60"
        />
      ) : state === "running" ? (
        <StatusIcon
          icon={LoaderCircleIcon}
          label={detail}
          className="animate-spin text-progress"
        />
      ) : state === "waiting" ? (
        <StatusIcon
          icon={CircleAlertIcon}
          label={detail}
          className="text-attention"
        />
      ) : finished && !busy ? (
        <>
          <span className="group-hover:hidden group-focus-within:hidden">
            {state === "attention" ? (
              <StatusIcon
                icon={CircleAlertIcon}
                label={detail}
                className="text-attention"
              />
            ) : (
              <StatusIcon
                icon={CircleCheckIcon}
                label={detail}
                className="text-done"
              />
            )}
          </span>
          <span className="hidden group-hover:block group-focus-within:block">
            {play}
          </span>
        </>
      ) : finished ? (
        <StatusIcon
          icon={state === "attention" ? CircleAlertIcon : CircleCheckIcon}
          label={detail}
          className={state === "attention" ? "text-attention" : "text-done"}
        />
      ) : (
        play
      )}
    </div>
  );
}

type StepState = "pending" | "running" | "waiting" | "done" | "failed";

export interface CvStep {
  name: string;
  state: StepState;
}

const CV_STEP_LABEL: Record<string, string> = {
  WriteCv: "Write CV",
  Compile: "Compile",
  Commit: "Commit",
  Merge: "Merge",
};

export function cvStepsOf(moment: Moment): CvStep[] {
  const { run } = moment;
  return CV_STAGES.map((stage) => {
    const name = CV_STEP_LABEL[stage] ?? stage;
    if (moment.cv) {
      return { name, state: "done" };
    }
    if (run?.produces !== "cv") {
      return { name, state: "pending" };
    }
    if (stage === "Merge" && run.waiting) {
      return { name, state: "waiting" };
    }
    const step = run.steps.findLast((each) => each.stage === stage);
    return { name, state: step?.status ?? "pending" };
  });
}

export function StepRow({
  number,
  step: { name, state },
  onApprove,
}: {
  number: number;
  step: CvStep;
  onApprove: () => void;
}) {
  return (
    <li className="flex h-6 items-center gap-3 text-muted-foreground">
      <span className="w-3.5 shrink-0 text-center text-xs tabular-nums">
        {number}
      </span>
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {state === "done" ? (
        <StatusIcon
          icon={CircleCheckIcon}
          label="Done"
          className="size-3.5 text-done"
        />
      ) : state === "running" ? (
        <StatusIcon
          icon={LoaderCircleIcon}
          label="Running"
          className="size-3.5 animate-spin text-progress"
        />
      ) : state === "failed" ? (
        <StatusIcon
          icon={CircleXIcon}
          label="Failed"
          className="size-3.5 text-destructive"
        />
      ) : state === "waiting" ? (
        <Button
          variant="ghost"
          size="icon"
          aria-label="Approve the merge"
          title="Approve the merge"
          onClick={onApprove}
          className="text-attention hover:text-attention"
        >
          <CheckIcon className="size-4" />
        </Button>
      ) : (
        <StatusIcon
          icon={DotIcon}
          label="Not run"
          className="text-muted-foreground/50"
        />
      )}
    </li>
  );
}

export function ActionList({
  items,
  cvSteps,
  ...row
}: {
  items: Progress[];
  cvSteps: CvStep[];
  primary: Produces;
  busy: boolean;
  onOpen: (tab: TabId) => void;
  onStart: (produces: Produces) => void;
  onApprove: () => void;
}) {
  const [first, ...then] = items;
  const locked = first?.state !== "done";
  return (
    <section aria-label="Actions" className="grid gap-1">
      <h3 className="pb-1 text-xs text-muted-foreground">Actions</h3>
      {first && <ActionRow item={first} locked={false} {...row} />}
      <ol
        aria-label={`After ${first?.title.toLowerCase()}`}
        className="ml-2 grid gap-1 border-l pl-5"
      >
        {then.map((item) => (
          <li key={item.tab}>
            <ActionRow item={item} locked={locked} {...row} />
            {item.tab === "cv" && (
              <ol
                aria-label="Steps of Tailor CV"
                className="mb-1 ml-2 grid border-l pl-5"
              >
                {cvSteps.map((step, at) => (
                  <StepRow
                    key={step.name}
                    number={at + 1}
                    step={step}
                    onApprove={row.onApprove}
                  />
                ))}
              </ol>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

export function FullAd() {
  const [open, setOpen] = useState(false);
  return (
    <section aria-label="Full ad" className="grid gap-3 border-t pt-6">
      <header className="flex flex-wrap items-baseline gap-x-2">
        <h3 className="text-xs text-muted-foreground">Full ad</h3>
        <span className="text-xs text-muted-foreground">
          also posted at{" "}
          {DUPLICATES.map(({ jobNum, source, url }, at) => (
            <span key={jobNum}>
              {at > 0 && ", "}
              <a
                href={url}
                target="_blank"
                rel="noreferrer"
                className="hover:underline"
              >
                {source}
              </a>
            </span>
          ))}
        </span>
      </header>
      <div
        className={
          open
            ? "relative"
            : "relative max-h-40 overflow-hidden mask-b-from-40% mask-b-to-100%"
        }
      >
        <Markdown text={DESCRIPTION} />
      </div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="inline-flex w-fit items-center gap-1 rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        {open ? "Show less" : "Show the whole ad"}
        <ChevronDownIcon className={open ? "size-4 rotate-180" : "size-4"} />
      </button>
    </section>
  );
}

export function StatusPicker({
  status,
  onChange,
}: {
  status: JobStatus;
  onChange: (status: JobStatus) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            aria-label="Status of job #42"
            className="-mx-1 inline-flex items-center gap-1 rounded-md px-1 outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50"
          />
        }
      >
        {STATUS_LABEL[status]}
        <ChevronDownIcon className="size-3.5 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {(Object.keys(STATUS_LABEL) as JobStatus[]).map((each) => (
          <DropdownMenuItem key={each} onClick={() => onChange(each)}>
            {STATUS_LABEL[each]}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function MockJobPage({
  moment,
  go,
}: {
  moment: Moment;
  go: (id: string, tab?: TabId) => void;
}) {
  const { run, thread } = moment;
  const [tab, setTab] = useState<TabId>(moment.tab);
  const [status, setStatus] = useState(moment.status);
  const [activity, setActivity] = useState(
    run !== undefined || moment.activity === true,
  );
  const running = run !== undefined;
  const primary: Produces = !moment.notes
    ? "research"
    : !moment.cv
      ? "cv"
      : "form";
  const markOf = (produces: Produces, filled?: boolean) =>
    run?.produces === produces ? "running" : filled ? "done" : "empty";
  const start = (produces: Produces, label: string, next: string) => (
    <Button
      variant={primary === produces ? "default" : "outline"}
      disabled={running}
      onClick={() => go(next)}
    >
      {label}
    </Button>
  );
  const stages = (produces: Produces) =>
    run?.produces === produces && (
      <RunStages run={run} onApprove={() => go("merged")} />
    );
  const unanswered = QUESTIONS.filter(
    ({ answer }) => answer === undefined,
  ).length;

  return (
    <div className="flex h-full min-h-0">
      <div className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto grid max-w-[52rem] content-start gap-5 px-6 pt-4 pb-24">
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              className="-ml-2"
              render={<a href="/" />}
              nativeButton={false}
            >
              <ArrowLeftIcon />
              Jobs
            </Button>
            <Button variant="ghost" size="icon" aria-label="Previous job">
              <ChevronLeftIcon />
            </Button>
            <Button variant="ghost" size="icon" aria-label="Next job">
              <ChevronRightIcon />
            </Button>
            <span className="flex-1" />
            {thread !== undefined && (
              <Button
                variant={activity ? "secondary" : "ghost"}
                aria-pressed={activity}
                onClick={() => setActivity(!activity)}
              >
                <MessagesSquareIcon />
                Activity
              </Button>
            )}
          </div>

          <h2 className="text-xl leading-7 font-semibold tracking-tight">
            Senior Frontend Engineer{" "}
            <span className="font-normal text-muted-foreground">#42</span>
          </h2>

          <Tabs.Root
            value={tab}
            onValueChange={(value) => setTab(value as TabId)}
            className="grid gap-5"
          >
            <Tabs.List
              aria-label="Job"
              className="relative flex gap-6 border-b"
            >
              <TabLabel value="overview">Overview</TabLabel>
              <TabLabel value="research">
                Research <Mark state={markOf("research", moment.notes)} />
              </TabLabel>
              <TabLabel value="cv">
                CV <Mark state={markOf("cv", moment.cv)} />
              </TabLabel>
              <TabLabel value="form">
                Form
                {moment.form ? (
                  <>
                    <span className="rounded-full bg-foreground/10 px-1.5 text-xs font-normal tabular-nums">
                      {QUESTIONS.length}
                    </span>
                    {unanswered > 0 && (
                      <span className="rounded-full bg-attention/10 px-1.5 text-xs font-normal text-attention">
                        {unanswered} to answer
                      </span>
                    )}
                  </>
                ) : (
                  <Mark state={markOf("form")} />
                )}
              </TabLabel>
              <Tabs.Indicator className="absolute bottom-[-1px] left-0 h-0.5 w-(--active-tab-width) translate-x-(--active-tab-left) rounded-full bg-foreground transition-all duration-200" />
            </Tabs.List>

            <Tabs.Panel value="overview" className="grid gap-10 outline-none">
              <div className="grid grid-cols-2 items-start gap-10">
                <dl aria-label="Facts" className="grid gap-5">
                  <div className="flex gap-3">
                    <FlagIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    <dt className="sr-only">Status</dt>
                    <dd className="leading-relaxed">
                      <StatusPicker status={status} onChange={setStatus} />
                    </dd>
                  </div>
                  {FACTS.map(({ label, icon: Icon, value, detail }) => (
                    <div key={label} className="flex gap-3">
                      <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                      <dt className="sr-only">{label}</dt>
                      <dd className="grid gap-1 leading-relaxed">
                        <span>{value}</span>
                        {detail && <span>{detail}</span>}
                      </dd>
                    </div>
                  ))}
                </dl>
                <ActionList
                  items={progressOf(moment, unanswered)}
                  cvSteps={cvStepsOf(moment)}
                  primary={primary}
                  busy={running}
                  onOpen={setTab}
                  onStart={(produces) =>
                    go(
                      {
                        research: "researching",
                        cv: "tailoring",
                        form: "form",
                      }[produces],
                      "overview",
                    )
                  }
                  onApprove={() => go("merged", "overview")}
                />
              </div>
              <FullAd />
            </Tabs.Panel>

            <Tabs.Panel value="research" className="grid gap-5 outline-none">
              {stages("research")}
              {moment.notes ? (
                <>
                  <Markdown text={NOTES} />
                  <div>
                    {start("research", "Research again", "researching")}
                  </div>
                </>
              ) : (
                <EmptyTab
                  title="Not researched yet"
                  holds="Company, team, product, hiring process, salary data."
                  action={start("research", "Research this job", "researching")}
                />
              )}
            </Tabs.Panel>

            <Tabs.Panel value="cv" className="grid gap-5 outline-none">
              {stages("cv")}
              {moment.cv ? (
                <>
                  <div className="flex flex-wrap items-center gap-3">
                    <code className="text-xs">{CV_PATH}</code>
                    <a
                      href={CV_PDF}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 underline underline-offset-2"
                    >
                      Open in a new tab{" "}
                      <ExternalLinkIcon className="size-3.5" />
                    </a>
                  </div>
                  <iframe
                    title={`CV for job #42`}
                    src={CV_PDF}
                    className="h-[75vh] w-full rounded-xl border"
                  />
                </>
              ) : (
                <EmptyTab
                  title="No CV for this job yet."
                  action={start("cv", "Tailor the CV", "tailoring")}
                />
              )}
            </Tabs.Panel>

            <Tabs.Panel value="form" className="grid gap-5 outline-none">
              {stages("form")}
              {moment.form ? (
                <>
                  <div className="flex flex-wrap items-center gap-3">
                    <a
                      href={FORM_URL}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-w-0 items-center gap-1 underline underline-offset-2"
                    >
                      <span className="truncate">The application form</span>
                      <ExternalLinkIcon className="size-3.5 shrink-0" />
                    </a>
                    <span className="flex-1" />
                    {start("form", "Prepare again", "form")}
                  </div>
                  <ol className="grid gap-3">
                    {QUESTIONS.map(({ question, answer }, at) => (
                      <Question
                        key={question}
                        number={at + 1}
                        question={question}
                        answer={answer}
                      />
                    ))}
                  </ol>
                </>
              ) : (
                <EmptyTab
                  title="The form is not prepared yet."
                  action={start("form", "Prepare the form", "form")}
                />
              )}
            </Tabs.Panel>
          </Tabs.Root>
        </div>
      </div>
      {activity && thread !== undefined && (
        <Activity
          thread={thread}
          empty={
            <EmptyThread
              suggestions={progressOf(moment, unanswered).map(
                ({ tab, title }) => ({
                  tab,
                  title,
                  locked: tab !== "research" && !moment.notes,
                }),
              )}
              onStart={(produces) =>
                go(
                  { research: "researching", cv: "tailoring", form: "form" }[
                    produces
                  ],
                  "overview",
                )
              }
            />
          }
          onClose={() => setActivity(false)}
        />
      )}
    </div>
  );
}

export function MomentBar({
  at,
  go,
  moments = MOMENTS,
}: {
  moments?: Moment[];
  at: number;
  go: (id: string, tab?: TabId) => void;
}) {
  const step = (by: number) =>
    go(moments[(at + by + moments.length) % moments.length]!.id);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target?.closest(
          "input, textarea, [contenteditable], [role=tablist], [role=menu]",
        )
      ) {
        return;
      }
      if (event.key === "ArrowLeft") {
        step(-1);
      }
      if (event.key === "ArrowRight") {
        step(1);
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });
  return (
    <div className="fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 items-center gap-1 rounded-full bg-foreground py-1 pr-1 pl-1 text-background shadow-lg">
      <button
        type="button"
        aria-label="Previous moment"
        className="grid size-7 place-items-center rounded-full hover:bg-background/20"
        onClick={() => step(-1)}
      >
        <ChevronLeftIcon className="size-4" />
      </button>
      <span className="min-w-44 px-1 text-center text-xs tabular-nums">
        {at + 1}/{moments.length} — {moments[at]!.label}
      </span>
      <button
        type="button"
        aria-label="Next moment"
        className="grid size-7 place-items-center rounded-full hover:bg-background/20"
        onClick={() => step(1)}
      >
        <ChevronRightIcon className="size-4" />
      </button>
    </div>
  );
}

export const momentIn = (search: string) =>
  Math.max(
    0,
    MOMENTS.findIndex(
      ({ id }) => id === new URLSearchParams(search).get("state"),
    ),
  );

export function JobPagePrototype() {
  const [at, setAt] = useState(() => momentIn(location.search));
  const [tab, setTab] = useState<TabId>();
  const go = (id: string, opened?: TabId) => {
    history.replaceState(null, "", `${location.pathname}?state=${id}`);
    setTab(opened);
    setAt(momentIn(location.search));
  };
  const moment = MOMENTS[at]!;
  return (
    <div className="flex h-dvh overflow-hidden py-2 pr-2">
      <NavRail />
      <main className="min-w-90 flex-1 overflow-hidden rounded-xl bg-card">
        <MockJobPage
          key={moment.id}
          moment={tab === undefined ? moment : { ...moment, tab }}
          go={go}
        />
      </main>
      <MomentBar at={at} go={go} />
    </div>
  );
}
