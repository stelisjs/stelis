import { Dialog } from "@base-ui/react/dialog";
import { Tabs } from "@base-ui/react/tabs";
import { FileTree, useFileTree } from "@pierre/trees/react";
import {
  ArrowLeftIcon,
  AwardIcon,
  CalendarClockIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleXIcon,
  CopyIcon,
  DotIcon,
  EllipsisIcon,
  ExternalLinkIcon,
  FileCodeIcon,
  FileQuestionMarkIcon,
  FileTextIcon,
  FileUserIcon,
  FlagIcon,
  LinkIcon,
  LoaderCircleIcon,
  PencilIcon,
  PlayIcon,
  SendIcon,
  SquareTerminalIcon,
  WrenchIcon,
  XIcon,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Button } from "../components/ui/button.tsx";
import { Checkbox } from "../components/ui/checkbox.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.tsx";
import { cn } from "../lib/utils.ts";
import { Markdown } from "../Markdown.tsx";
import { NavRail } from "../NavRail.tsx";
import {
  AD_URL,
  BOT,
  BOTS,
  BotAvatar,
  CV_PDF,
  DESCRIPTION,
  DUPLICATES,
  FACTS,
  MOMENTS,
  MomentBar,
  NOTES,
  QUESTIONS,
  Question,
  StatusIcon,
  StatusPicker,
  cvStepsOf,
  progressOf,
  type CvStep,
  type Moment,
  type Note,
  type Produces,
  type Progress,
} from "./JobPagePrototype.tsx";
import "../job-search.css";

type MainTab = "overview" | "files";

const JOB_FACTS = FACTS.filter(({ label }) => label !== "Summary").flatMap(
  (fact) => {
    if (fact.label === "Role") {
      return [
        fact,
        {
          label: "Experience",
          icon: AwardIcon,
          value: "5+ years of experience",
          detail: undefined,
        },
      ];
    }
    if (fact.label === "Dates") {
      return [
        { ...fact, label: "Posted", detail: undefined },
        {
          label: "Deadline",
          icon: CalendarClockIcon,
          value: fact.detail,
          detail: undefined,
        },
      ];
    }
    if (fact.label === "Company") {
      return [
        { ...fact, value: "Acme" },
        {
          label: "Sources",
          icon: LinkIcon,
          value: [{ source: "LinkedIn", url: AD_URL }, ...DUPLICATES].map(
            ({ source, url }, at) => (
              <span key={source}>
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
            ),
          ),
          detail: undefined,
        },
      ];
    }
    return [fact];
  },
);

const withoutMerge = (thread: Note[] | undefined) =>
  thread
    ?.filter(
      ({ text }) => !/^(Merge succeeded|Looks good, merging\.)$/.test(text),
    )
    .map((note) => ({
      ...note,
      text: note.text.replace(", waiting for your approval", ""),
    }));

const JOB_MOMENTS: Moment[] = MOMENTS.filter(({ id }) => id !== "approve").map(
  (moment) => ({
    ...moment,
    ...(moment.id === "merged" && { id: "committed", label: "CV committed" }),
    thread: withoutMerge(moment.thread),
  }),
);

const momentIn = (search: string) =>
  Math.max(
    0,
    JOB_MOMENTS.findIndex(
      ({ id }) => id === new URLSearchParams(search).get("state"),
    ),
  );

const stepsOf = (moment: Moment) =>
  cvStepsOf(moment).filter(({ name }) => name !== "Merge");

const progressFor = (moment: Moment, unanswered: number) =>
  progressOf(moment, unanswered).map((item) => ({
    ...item,
    detail: item.detail.replace("Merged as", "Committed as"),
  }));

const REVIEWS = `## Glassdoor, 31 reviews

**3.9 of 5**, and 78% would recommend Acme to a friend. Most reviews come from engineering and sales.

## What people like

- Small teams with real ownership, mentioned in 12 reviews
- The founders answer questions openly at the monthly all-hands
- Hybrid is taken seriously, nobody counts office days

## What people complain about

- Pay rises are slow after the first year, mentioned in 7 reviews
- The roadmap changed often in 2024, less so since the Series B
- Sales and engineering disagree about priorities

## From engineers

> "The editor team is the best one I have worked in. Reviews are fast and kind." Senior engineer, 2 years

> "Good people, but you have to push for a raise yourself." Frontend engineer, 3 years

## Interview reports

Six reports, and all describe the same three steps. The take-home is a small collaborative text field and takes closer to five hours than three.`;

const CV_SOURCE = `#import "template.typ": cv, entry

#show: cv.with(
  name: "Ana Horvat",
  title: "Senior Frontend Engineer",
  contact: ("ana@example.com", "Zagreb, Croatia"),
)

= Summary
Frontend engineer with nine years of React. Spent the last four building a
collaborative editor and led its move from operational transforms to CRDTs.

= Experience
#entry(
  role: "Senior Frontend Engineer",
  company: "Papyrus",
  dates: "2022 to now",
)[
  - Led the move of the editor from operational transforms to CRDTs
  - Cut the sync conflicts users reported by 80%
  - Mentored three engineers who joined the editor team
]`;

type FileState = "writing" | "attention" | "saved";

interface WorkFile {
  id: string;
  title: string;
  path: string;
  icon: ComponentType<{ className?: string }>;
  by?: Produces;
  state: FileState;
  status: string;
}

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

function filesOf(moment: Moment, unanswered: number): WorkFile[] {
  const { run } = moment;
  const files: WorkFile[] = [];
  const mark = (state: FileState, status: string) => ({ state, status });

  const researching = run?.produces === "research";
  if (researching || moment.notes) {
    const research = researching
      ? mark("writing", "The job researcher is writing it")
      : mark("saved", "Saved");
    files.push(
      {
        id: "company",
        title: "Company notes",
        path: "research/company.md",
        icon: FileTextIcon,
        by: "research",
        ...research,
      },
      {
        id: "reviews",
        title: "Glassdoor reviews",
        path: "research/glassdoor-reviews.md",
        icon: FileTextIcon,
        by: "research",
        ...research,
      },
    );
  }

  const tailoring = run?.produces === "cv";
  if (tailoring || moment.cv) {
    const cv = moment.cv
      ? mark("saved", "Saved")
      : mark("writing", "The CV tailor is writing it");
    if (moment.cv) {
      files.push({
        id: "cv",
        title: "CV",
        path: "cv/acme-senior-frontend-engineer.pdf",
        icon: FileUserIcon,
        by: "cv",
        ...cv,
      });
    }
    files.push({
      id: "cv-source",
      title: "CV source",
      path: "cv/acme-senior-frontend-engineer.typ",
      icon: FileCodeIcon,
      by: "cv",
      ...cv,
    });
  }

  if (moment.form) {
    files.push({
      id: "answers",
      title: "Form answers",
      path: "application/answers.md",
      icon: FileQuestionMarkIcon,
      by: "form",
      ...(unanswered > 0
        ? mark("attention", `${unanswered} to answer`)
        : mark("saved", "Saved")),
    });
  }
  return files;
}

const TREE_STYLE = {
  "--trees-bg-override": "transparent",
  "--trees-fg-override": "var(--foreground)",
  "--trees-fg-muted-override": "var(--muted-foreground)",
  "--trees-bg-muted-override": "var(--muted)",
  "--trees-selected-bg-override": "var(--muted)",
  "--trees-accent-override": "var(--attention)",
  "--trees-border-color-override": "var(--border)",
  height: "20rem",
} as CSSProperties;

const TREE_CSS = `
  [data-item-git-status="added"] {
    --trees-item-git-status-color: var(--trees-fg);
  }
  [data-item-git-status="added"] > [data-item-section="content"] {
    font-weight: 600;
  }
  [data-item-git-status="added"] > [data-item-section="git"] {
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 0;
  }
  [data-item-git-status="added"] > [data-item-section="git"]::after {
    content: "";
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 999px;
    background: var(--attention);
  }
  [data-item-contains-git-change] > [data-item-section="git"] {
    color: var(--attention);
  }
  [data-item-section="decoration"] {
    flex: none;
    color: var(--trees-fg-muted);
  }
`;

const TREE_WIDTH = { min: 160, max: 480, step: 16 };
let treeWidth = 224;

function TreeResizer({
  width,
  onWidth,
}: {
  width: number;
  onWidth: (width: number) => void;
}) {
  const clamp = (value: number) =>
    Math.min(TREE_WIDTH.max, Math.max(TREE_WIDTH.min, value));
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize files"
      aria-valuemin={TREE_WIDTH.min}
      aria-valuemax={TREE_WIDTH.max}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        const startX = event.clientX;
        const startWidth = width;
        const move = (moved: PointerEvent) =>
          onWidth(clamp(startWidth + moved.clientX - startX));
        const target = event.currentTarget;
        target.addEventListener("pointermove", move);
        target.addEventListener(
          "pointerup",
          () => target.removeEventListener("pointermove", move),
          { once: true },
        );
      }}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") {
          onWidth(clamp(width - TREE_WIDTH.step));
        }
        if (event.key === "ArrowRight") {
          onWidth(clamp(width + TREE_WIDTH.step));
        }
      }}
      className="group absolute inset-y-0 -right-3 flex w-3 cursor-col-resize touch-none justify-center outline-none"
    >
      <span className="h-full w-px bg-transparent transition-colors group-hover:bg-border group-focus-visible:bg-ring group-active:bg-ring" />
    </div>
  );
}

function ResizableFiles({ tree, view }: { tree: ReactNode; view: ReactNode }) {
  const [width, setWidth] = useState(treeWidth);
  return (
    <div
      className="grid items-start gap-6"
      style={{ gridTemplateColumns: `${width}px minmax(0, 1fr)` }}
    >
      <div className="relative min-w-0 self-stretch">
        {tree}
        <TreeResizer
          width={width}
          onWidth={(next) => {
            treeWidth = next;
            setWidth(next);
          }}
        />
      </div>
      {view}
    </div>
  );
}

function WorkFileTree({
  files,
  opened,
  selected,
  onOpen,
}: {
  files: WorkFile[];
  opened: ReadonlySet<string>;
  selected: string | undefined;
  onOpen: (id: string) => void;
}) {
  const unread = files
    .filter((file) => file.state !== "writing" && !opened.has(file.id))
    .map(({ path }) => ({ path, status: "added" as const }));
  const selectedPath = files.find(({ id }) => id === selected)?.path;
  const open = useRef(onOpen);
  open.current = onOpen;
  const { model } = useFileTree({
    paths: files.map(({ path }) => path),
    initialExpansion: "open",
    icons: { set: "standard", colored: false },
    unsafeCSS: TREE_CSS,
    initialSelectedPaths: selectedPath === undefined ? [] : [selectedPath],
    gitStatus: unread,
    labels: {
      gitStatusTitles: { added: "New" },
      containsGitStatusTitle: "Has new files",
    },
    renderRowDecoration: ({ item }) => {
      const file = files.find(({ path }) => path === item.path);
      if (file?.state === "writing") {
        return { text: "writing", title: file.status };
      }
      if (file?.state === "attention") {
        return { text: file.status };
      }
      return null;
    },
    onSelectionChange: (paths) => {
      const file = files.find(({ path }) => path === paths.at(-1));
      if (file && file.id !== selected) {
        open.current(file.id);
      }
    },
  });
  const unreadKey = unread.map(({ path }) => path).join("|");
  useEffect(() => {
    model.setGitStatus(unread);
  }, [model, unreadKey]);
  useEffect(() => {
    for (const path of model.getSelectedPaths()) {
      if (path !== selectedPath) {
        model.getItem(path)?.deselect();
      }
    }
    if (
      selectedPath !== undefined &&
      !model.getItem(selectedPath)?.isSelected()
    ) {
      model.getItem(selectedPath)?.select();
    }
  }, [model, selectedPath]);
  return (
    <FileTree
      model={model}
      aria-label="Files"
      className="min-w-0"
      style={TREE_STYLE}
    />
  );
}

function FileBody({ file }: { file: WorkFile }) {
  if (file.state === "writing") {
    return (
      <p className="rounded-xl border border-dashed px-6 py-10 text-center text-muted-foreground">
        {file.status}. It shows here when it is saved.
      </p>
    );
  }
  if (file.id === "company") {
    return <Markdown text={NOTES} />;
  }
  if (file.id === "reviews") {
    return <Markdown text={REVIEWS} />;
  }
  if (file.id === "cv") {
    return (
      <iframe
        title="CV for job #42"
        src={CV_PDF}
        className="h-[75vh] w-full rounded-xl border"
      />
    );
  }
  if (file.id === "cv-source") {
    return (
      <pre className="overflow-x-auto rounded-xl border bg-muted/40 p-4 text-xs leading-relaxed">
        {CV_SOURCE}
      </pre>
    );
  }
  return (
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
  );
}

const FILE_TEXT: Record<string, string> = {
  company: NOTES,
  reviews: REVIEWS,
  "cv-source": CV_SOURCE,
  answers: QUESTIONS.map(
    ({ question, answer }) =>
      `## ${question}\n\n${answer ?? "Needs your answer"}`,
  ).join("\n\n"),
};

const textUrl = (file: WorkFile) =>
  URL.createObjectURL(
    new Blob([FILE_TEXT[file.id] ?? ""], { type: "text/plain;charset=utf-8" }),
  );

function FileView({ file }: { file: WorkFile }) {
  return (
    <section aria-label={file.title} className="grid gap-3">
      <header className="flex justify-end">
        <a
          href={file.id === "cv" ? CV_PDF : textUrl(file)}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-muted-foreground hover:underline"
        >
          Open in a new tab <ExternalLinkIcon className="size-3.5" />
        </a>
      </header>
      <FileBody file={file} />
    </section>
  );
}

type RunState = Progress["state"] | CvStep["state"];

function StateIcon({
  state,
  label,
  small,
}: {
  state: RunState;
  label: string;
  small?: boolean;
}) {
  const size = small ? "size-3.5" : "size-4";
  if (state === "done") {
    return (
      <StatusIcon
        icon={CircleCheckIcon}
        label={label}
        className={cn(size, "text-done")}
      />
    );
  }
  if (state === "running") {
    return (
      <StatusIcon
        icon={LoaderCircleIcon}
        label={label}
        className={cn(size, "animate-spin text-progress")}
      />
    );
  }
  if (state === "waiting" || state === "attention") {
    return (
      <StatusIcon
        icon={CircleAlertIcon}
        label={label}
        className={cn(size, "text-attention")}
      />
    );
  }
  if (state === "failed") {
    return (
      <StatusIcon
        icon={CircleXIcon}
        label={label}
        className={cn(size, "text-destructive")}
      />
    );
  }
  return (
    <StatusIcon
      icon={DotIcon}
      label={label}
      className="text-muted-foreground/50"
    />
  );
}

const STEP_STATE_LABEL: Record<CvStep["state"], string> = {
  pending: "Not run",
  running: "Running",
  waiting: "Waiting",
  done: "Done",
  failed: "Failed",
};

function Breakdown({
  items,
  steps,
  files,
  className,
  editing = false,
  skipped,
  onSkip,
  onOpenFile,
}: {
  className?: string;
  items: Progress[];
  steps: CvStep[];
  files: WorkFile[];
  editing?: boolean;
  skipped?: ReadonlySet<Produces>;
  onSkip?: (tab: Produces) => void;
  onOpenFile: (id: string) => void;
}) {
  const row = ({ tab, title, state, detail }: Progress, number: number) => {
    const file = files.find((each) => each.by === tab);
    const idle = state === "empty";
    const skip = skipped?.has(tab) === true;
    return (
      <div className="flex h-7 items-center gap-3">
        <span
          className={cn(
            "w-4 shrink-0 text-center text-xs tabular-nums",
            idle ? "text-muted-foreground/60" : "text-muted-foreground",
          )}
        >
          {number}
        </span>
        {file ? (
          <button
            type="button"
            title={`Open ${nameOf(file.path)}`}
            onClick={() => onOpenFile(file.id)}
            className="min-w-0 flex-1 truncate rounded-sm text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            {title}
          </button>
        ) : (
          <span
            className={cn(
              "min-w-0 flex-1 truncate",
              idle && "text-muted-foreground",
            )}
          >
            {title}
          </span>
        )}
        {editing ? (
          <span className="grid size-7 shrink-0 place-items-center">
            <Checkbox
              aria-label={`Run ${title}`}
              checked={!skip}
              onCheckedChange={() => onSkip?.(tab)}
            />
          </span>
        ) : skip && idle ? (
          <span className="shrink-0 text-xs text-muted-foreground/60">
            skipped
          </span>
        ) : (
          <StateIcon state={state} label={detail} />
        )}
      </div>
    );
  };
  return (
    <ol id="run-breakdown" className={cn("grid gap-1 pb-1", className)}>
      {items.map((item, at) => (
        <li key={item.tab}>
          {row(item, at + 1)}
          {item.tab === "cv" && (
            <ul
              aria-label="Steps of Tailor CV"
              className="mb-1 ml-2 grid border-l pl-5"
            >
              {steps.map(({ name, state }) => (
                <li
                  key={name}
                  className="flex h-6 items-center gap-3 text-muted-foreground"
                >
                  <span className="grid w-3.5 shrink-0 place-items-center">
                    <span className="size-1 rounded-full bg-muted-foreground/60" />
                  </span>
                  <span className="min-w-0 flex-1 truncate">{name}</span>
                  <StateIcon
                    state={state}
                    label={STEP_STATE_LABEL[state]}
                    small
                  />
                </li>
              ))}
            </ul>
          )}
        </li>
      ))}
    </ol>
  );
}

function RunStatus({
  items,
  steps,
  files,
  unanswered,
  editing,
  skipped,
  controls,
  onSkip,
  onOpenFile,
}: {
  items: Progress[];
  steps: CvStep[];
  files: WorkFile[];
  unanswered: number;
  editing: boolean;
  skipped: ReadonlySet<Produces>;
  controls: ReactNode;
  onSkip: (tab: Produces) => void;
  onOpenFile: (id: string) => void;
}) {
  const running = items.some(({ state }) => state === "running");
  const [open, setOpen] = useState(running);
  const done = items.filter(
    ({ state }) => state === "done" || state === "attention",
  ).length;

  const status: { icon?: ReactNode; text?: ReactNode } = running
    ? {}
    : done === 0
      ? { text: "Not started" }
      : done < items.length
        ? { text: `${done} of ${items.length} done` }
        : unanswered > 0
          ? {
              icon: <StateIcon state="attention" label="Done" />,
              text: (
                <span className="text-attention">{unanswered} to answer</span>
              ),
            }
          : { icon: <StateIcon state="done" label="Done" />, text: "Done" };

  return (
    <section aria-label="Workflow" className="shrink-0 border-t">
      <div className="flex h-12 items-center gap-1 pr-3 pl-2">
        <button
          type="button"
          aria-expanded={open || editing}
          aria-controls="run-breakdown"
          onClick={() => setOpen(!open)}
          className="flex h-8 min-w-0 flex-1 items-center gap-1 rounded-md pr-2 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <ChevronRightIcon
            className={cn(
              "mx-1 size-4 shrink-0 text-muted-foreground transition-transform",
              (open || editing) && "rotate-90",
            )}
          />
          <span className="shrink-0 font-medium">Workflow</span>
          {status.icon}
          <span
            className={cn(
              "truncate text-muted-foreground",
              !status.icon && "ml-1",
            )}
          >
            {status.text}
          </span>
        </button>
        {controls}
      </div>
      {(open || editing) && (
        <Breakdown
          className="pr-3 pb-3 pl-9"
          items={items}
          steps={steps}
          files={files}
          editing={editing}
          skipped={skipped}
          onSkip={onSkip}
          onOpenFile={onOpenFile}
        />
      )}
    </section>
  );
}

function Members() {
  return (
    <Dialog.Root>
      <Dialog.Trigger
        aria-label={`In this thread: ${BOTS.map(({ name }) => BOT[name]?.title).join(", ")}`}
        className="flex cursor-pointer items-center rounded-full p-0.5 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        {BOTS.map(({ name }) => (
          <BotAvatar
            key={name}
            bot={name}
            className="-ml-1.5 size-6 ring-2 ring-timeline first:ml-0"
          />
        ))}
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/30" />
        <Dialog.Popup className="fixed top-1/2 left-1/2 z-50 grid w-[26rem] max-w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 gap-5 rounded-xl bg-card p-5 text-sm shadow-lg ring-1 ring-foreground/10 outline-none">
          <header className="flex items-start gap-3">
            <div className="grid flex-1 gap-1">
              <Dialog.Title className="font-semibold">
                In this thread
              </Dialog.Title>
              <Dialog.Description className="text-muted-foreground">
                Mention a bot to ask it about this job.
              </Dialog.Description>
            </div>
            <Dialog.Close
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Close"
                  className="-mt-1 -mr-1"
                />
              }
            >
              <XIcon />
            </Dialog.Close>
          </header>
          <ul className="grid gap-4">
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
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

const STARTS: Record<string, { bot: string; does: string }> = {
  "Research started": {
    bot: "job-researcher",
    does: "is getting more details on the job",
  },
  "Write cv started": {
    bot: "cv-tailor",
    does: "is writing a CV for this job",
  },
  "Prepare form started": {
    bot: "application-writer",
    does: "is answering the application form",
  },
};

const TOOL_TARGET: Record<string, string> = {
  GetJobAd: "job #42",
  WebSearch: "Acme engineering blog sync layer",
  WebFetch: "acme.example.com/blog/sync-layer",
  SaveJobNotes: "research/company.md",
  Read: "about.md",
  Edit: "cv/acme-senior-frontend-engineer.typ",
  SaveApplicationForm: "application/answers.md",
};

const sessionUrl = (bot: string) =>
  `${location.pathname}?${new URLSearchParams({ session: bot })}`;

const openSession = (bot: string) =>
  window.open(sessionUrl(bot), "_blank", "popup,width=960,height=640");

const ROW = "grid grid-cols-[2.25rem_minmax(0,1fr)] gap-x-2.5";
const SYSTEM_NOTE =
  "pl-[2.875rem] text-[0.8125rem] text-muted-foreground opacity-75";

function StartNote({ note, live }: { note: Note; live: boolean }) {
  const { bot, does } = STARTS[note.text]!;
  return (
    <p className={SYSTEM_NOTE}>
      <span>
        <span className="font-medium">@{bot}</span>{" "}
        <span className={cn(live && "shimmer")}>{does}</span>{" "}
        <a
          href={sessionUrl(bot)}
          target="_blank"
          rel="noreferrer"
          className="ml-1 whitespace-nowrap underline-offset-2 hover:text-foreground hover:underline"
          onClick={(event) => {
            event.preventDefault();
            openSession(bot);
          }}
        >
          <SquareTerminalIcon className="mr-1 inline size-3.5 align-[-0.15em]" />
          claude session
        </a>
      </span>
    </p>
  );
}

function UsedTools({ tools }: { tools: string[] }) {
  return (
    <ul aria-label="Used tools" className="mt-2 grid gap-1.5 border-l pl-3">
      {tools.map((tool) => (
        <li
          key={tool}
          className="flex min-w-0 items-center gap-2 text-[0.8125rem] text-muted-foreground"
        >
          <CircleCheckIcon className="size-3.5 shrink-0" />
          <span className="shrink-0 text-foreground">{tool}</span>
          <span className="truncate">{TOOL_TARGET[tool]}</span>
        </li>
      ))}
    </ul>
  );
}

function BotNote({ note, follows }: { note: Note; follows: boolean }) {
  const [tools, setTools] = useState(false);
  const [copied, setCopied] = useState(false);
  const title = BOT[note.from]?.title ?? note.from;
  return (
    <article
      aria-label={title}
      className={cn(ROW, "group/note relative", follows && "-mt-2")}
    >
      {follows ? <span /> : <BotAvatar bot={note.from} className="size-9" />}
      <div className="grid min-w-0 justify-items-start gap-1">
        {!follows && (
          <strong className="text-[0.8125rem] leading-4 font-semibold">
            {title}
          </strong>
        )}
        <div className="max-w-full rounded-2xl rounded-tl-md border bg-card px-3.5 py-2">
          <Markdown text={note.text} className="leading-normal" />
          {tools && note.tools && <UsedTools tools={note.tools} />}
        </div>
      </div>
      <div className="absolute -top-2 right-0 flex gap-0.5 rounded-lg border bg-card p-0.5 opacity-0 shadow-xs transition-opacity group-hover/note:opacity-100 has-focus-visible:opacity-100 has-aria-expanded:opacity-100">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Copy message"
          title={copied ? "Copied" : "Copy message"}
          onClick={() => {
            void navigator.clipboard?.writeText(note.text);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          }}
        >
          {copied ? <CheckIcon /> : <CopyIcon />}
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="Message options"
                title="Message options"
              />
            }
          >
            <EllipsisIcon />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto min-w-40">
            {note.tools && (
              <DropdownMenuItem onClick={() => setTools(!tools)}>
                <WrenchIcon />
                {tools ? "Hide used tools" : "Used tools"}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem onClick={() => openSession(note.from)}>
              <SquareTerminalIcon />
              Open Claude session
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </article>
  );
}

function ChatNote({
  note,
  follows,
  live,
}: {
  note: Note;
  follows: boolean;
  live: boolean;
}) {
  if (note.text in STARTS) {
    return <StartNote note={note} live={live} />;
  }
  if (note.from === "system") {
    return (
      <p className={SYSTEM_NOTE}>
        {note.text.charAt(0).toLowerCase() + note.text.slice(1)}
      </p>
    );
  }
  if (note.from === "you") {
    return (
      <p className="max-w-[85%] justify-self-end rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-primary-foreground">
        {note.text}
      </p>
    );
  }
  return <BotNote note={note} follows={follows} />;
}

const replyTo = (text: string): Note => ({
  from:
    BOTS.find(({ name }) => text.includes(`@${name}`))?.name ??
    "job-researcher",
  tools: ["GetJobAd", "WebSearch"],
  text: "This is a mock, so there is nothing to look up. A real answer shows up here.",
});

function Chat({
  thread: given,
  running,
  footer,
}: {
  thread: Note[];
  running: boolean;
  footer?: ReactNode;
}) {
  const [sent, setSent] = useState<Note[]>([]);
  const [draft, setDraft] = useState("");
  const thread = [...given, ...sent];
  const send = () => {
    const text = draft.trim();
    if (text === "") {
      return;
    }
    setSent((before) => [...before, { from: "you", text }]);
    setDraft("");
    setTimeout(() => setSent((before) => [...before, replyTo(text)]), 900);
  };
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [given, sent]);
  const lastStart = thread.findLastIndex(({ text }) => text in STARTS);
  return (
    <>
      <div
        ref={scroller}
        className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto p-4"
      >
        {thread.length === 0 ? (
          <div className="grid gap-1 pt-6 text-center">
            <h4 className="font-medium">Nothing here yet</h4>
            <p className="text-muted-foreground">
              Ask about this job, or press{" "}
              <PlayIcon
                role="img"
                aria-label="play"
                className="inline size-3.5 align-[-0.15em] text-foreground"
              />{" "}
              to start the workflow.
            </p>
          </div>
        ) : (
          <>
            <p className="text-center text-xs text-muted-foreground">
              Job #42: Senior Frontend Engineer at Acme
            </p>
            {thread.map((note, at) => (
              <ChatNote
                key={at}
                note={note}
                follows={thread[at - 1]?.from === note.from}
                live={running && at === lastStart}
              />
            ))}
          </>
        )}
      </div>
      {footer}
      <form
        className="p-3"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <div className="flex items-center gap-2 rounded-2xl border bg-card py-1.5 pr-1.5 pl-3.5 focus-within:ring-2 focus-within:ring-ring/50">
          <input
            aria-label="Message"
            placeholder="Ask about this job"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
          />
          <Button
            type="submit"
            size="icon"
            aria-label="Send"
            disabled={draft.trim() === ""}
          >
            <SendIcon />
          </Button>
        </div>
      </form>
    </>
  );
}

const SESSION_LINES = [
  "> research this job and save your notes",
  "",
  "⏺ GetJobAd(job #42)",
  "  ⎿ Senior Frontend Engineer at Acme, Zagreb, hybrid",
  "⏺ WebSearch(Acme engineering blog sync layer)",
  "  ⎿ 8 results",
  "⏺ WebFetch(acme.example.com/blog/sync-layer)",
  "  ⎿ Received 41.2kB",
  "",
  "⏺ Acme's engineering blog has a post on their sync layer by the",
  "  hiring manager. Reading it and their Glassdoor page now.",
];

function SessionWindow({ bot }: { bot: string }) {
  return (
    <main className="h-dvh overflow-auto bg-neutral-950 p-4 font-mono text-[0.8125rem] leading-relaxed whitespace-pre text-neutral-200">
      <p className="text-neutral-500">
        claude · {bot} · job #42 · worktree job-42
      </p>
      {SESSION_LINES.map((line, at) => (
        <p key={at}>{line === "" ? " " : line}</p>
      ))}
      <p className="animate-pulse">▋</p>
    </main>
  );
}

function Activity({
  moment,
  files,
  unanswered,
  skipped,
  onSkip,
  onStart,
  onOpenFile,
}: {
  moment: Moment;
  files: WorkFile[];
  unanswered: number;
  skipped: ReadonlySet<Produces>;
  onSkip: (tab: Produces) => void;
  onStart: (from: Produces) => void;
  onOpenFile: (id: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const thread = moment.thread ?? [];
  const items = progressFor(moment, unanswered);
  const taken = items.filter(({ tab }) => !skipped.has(tab));
  const next = taken.find(({ state }) => state === "empty") ?? taken[0];
  const start = taken.every(({ state }) => state === "empty")
    ? "Start"
    : next?.state === "empty"
      ? "Continue"
      : "Start again";
  const running = items.some(({ state }) => state === "running");
  const controls = running ? (
    <StateIcon state="running" label="Running" />
  ) : (
    <div className="flex shrink-0 items-center gap-1">
      <Button
        variant={editing ? "secondary" : "ghost"}
        size="icon"
        aria-label={editing ? "Done editing the workflow" : "Edit the workflow"}
        title={editing ? "Done editing the workflow" : "Edit the workflow"}
        onClick={() => setEditing(!editing)}
      >
        {editing ? <CheckIcon /> : <PencilIcon />}
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label={start}
        title={start}
        disabled={editing || next === undefined}
        onClick={() => next && onStart(next.tab)}
      >
        <PlayIcon className="size-4" />
      </Button>
    </div>
  );
  const status = (
    <RunStatus
      items={items}
      steps={stepsOf(moment)}
      files={files}
      unanswered={unanswered}
      editing={editing}
      skipped={skipped}
      controls={controls}
      onSkip={onSkip}
      onOpenFile={onOpenFile}
    />
  );

  return (
    <aside
      aria-label="Activity"
      className="flex w-[28rem] shrink-0 flex-col border-l bg-timeline"
    >
      <header className="flex h-12 shrink-0 items-center justify-between border-b pr-3 pl-4">
        <h3 className="text-sm font-semibold">Activity</h3>
        <Members />
      </header>
      <Chat thread={thread} running={running} footer={status} />
    </aside>
  );
}

const NEXT: Record<Produces, string> = {
  research: "researching",
  cv: "tailoring",
  form: "form",
};

const MAIN_TAB =
  "flex h-9 items-center gap-1.5 rounded-sm text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 data-[active]:font-medium data-[active]:text-foreground";

function Workspace({
  moment,
  tab,
  onTab,
  fileId,
  opened,
  skipped,
  onSkip,
  onOpenFile,
  go,
}: {
  tab: MainTab;
  onTab: (tab: MainTab) => void;
  skipped: ReadonlySet<Produces>;
  onSkip: (tab: Produces) => void;
  opened: ReadonlySet<string>;
  moment: Moment;
  fileId: string | undefined;
  onOpenFile: (id: string | undefined) => void;
  go: (id: string) => void;
}) {
  const [status, setStatus] = useState(moment.status);
  const unanswered = QUESTIONS.filter(
    ({ answer }) => answer === undefined,
  ).length;
  const files = filesOf(moment, unanswered);
  const file = files.find((each) => each.id === fileId);
  const unread = files.some(
    (each) => each.state !== "writing" && !opened.has(each.id),
  );
  const facts = (
    <dl aria-label="Facts" className="grid gap-5">
      <div className="flex gap-3">
        <FlagIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <dt className="sr-only">Status</dt>
        <dd className="leading-relaxed">
          <StatusPicker status={status} onChange={setStatus} />
        </dd>
      </div>
      {JOB_FACTS.map(({ label, icon: Icon, value, detail }) => (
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
  );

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
          </div>

          <h2 className="text-xl leading-7 font-semibold tracking-tight">
            Senior Frontend Engineer{" "}
            <span className="font-normal text-muted-foreground">#42</span>
          </h2>

          <Tabs.Root
            value={tab}
            onValueChange={(value) => onTab(value as MainTab)}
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
                {unread && (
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
              <div className="pt-1">{facts}</div>
              <section aria-label="Job ad" className="pt-1">
                <Markdown text={DESCRIPTION} />
              </section>
            </Tabs.Panel>
            <Tabs.Panel value="files" className="outline-none">
              {files.length === 0 ? (
                <p className="pt-1 leading-relaxed text-muted-foreground">
                  No files yet. The workflow writes them here.
                </p>
              ) : (
                <ResizableFiles
                  tree={
                    <WorkFileTree
                      files={files}
                      opened={opened}
                      selected={file?.id}
                      onOpen={onOpenFile}
                    />
                  }
                  view={
                    file ? (
                      <FileView file={file} />
                    ) : (
                      <p className="pt-1 leading-relaxed text-muted-foreground">
                        Select a file to read it.
                      </p>
                    )
                  }
                />
              )}
            </Tabs.Panel>
          </Tabs.Root>
        </div>
      </div>
      <Activity
        moment={moment}
        files={files}
        unanswered={unanswered}
        skipped={skipped}
        onSkip={onSkip}
        onStart={(produces) => go(NEXT[produces])}
        onOpenFile={onOpenFile}
      />
    </div>
  );
}

export function JobWorkspacePrototype() {
  const session = new URLSearchParams(location.search).get("session");
  return session === null ? <JobWorkspace /> : <SessionWindow bot={session} />;
}

function JobWorkspace() {
  const [at, setAt] = useState(() => momentIn(location.search));
  const [fileId, setFileId] = useState(
    () => new URLSearchParams(location.search).get("file") ?? undefined,
  );
  const [tab, setTab] = useState<MainTab>(
    fileId === undefined ? "overview" : "files",
  );
  const [opened, setOpened] = useState<ReadonlySet<string>>(
    () => new Set(["ad", "company", ...(fileId === undefined ? [] : [fileId])]),
  );
  const [skipped, setSkipped] = useState<ReadonlySet<Produces>>(new Set());
  const moment = JOB_MOMENTS[at]!;
  useEffect(() => {
    const query = new URLSearchParams({
      state: moment.id,
      ...(fileId === undefined ? {} : { file: fileId }),
    });
    history.replaceState(null, "", `${location.pathname}?${query}`);
  }, [moment.id, fileId]);
  const go = (id: string) =>
    setAt(
      Math.max(
        0,
        JOB_MOMENTS.findIndex((each) => each.id === id),
      ),
    );

  return (
    <div className="flex h-dvh overflow-hidden py-2 pr-2">
      <NavRail />
      <main className="min-w-90 flex-1 overflow-hidden rounded-xl bg-card">
        <Workspace
          key={moment.id}
          moment={moment}
          tab={tab}
          onTab={setTab}
          fileId={fileId}
          opened={opened}
          skipped={skipped}
          onSkip={(tab) => {
            const next = new Set(skipped);
            if (!next.delete(tab)) {
              next.add(tab);
            }
            setSkipped(next);
          }}
          onOpenFile={(id) => {
            setFileId(id);
            if (id !== undefined) {
              setOpened((before) => new Set(before).add(id));
              setTab("files");
            }
          }}
          go={go}
        />
      </main>
      <MomentBar at={at} go={go} moments={JOB_MOMENTS} />
    </div>
  );
}
