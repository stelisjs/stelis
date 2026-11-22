import { cn } from "cn";
import {
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  FileDiffIcon,
  LoaderIcon,
  PlayIcon,
  PlusIcon,
  RotateCwIcon,
  SquareIcon,
  TerminalIcon,
  XIcon,
} from "lucide-react";
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type FormEvent,
  type ReactNode,
} from "react";
import { SessionTerminal } from "stelisjs/react";
import {
  closedReason,
  type Issue,
  type IssueStep,
  type StepStatus,
} from "../../projections/issueProjection.ts";
import {
  atStep,
  awaitedApproval,
  documentOf,
  labelOf,
  lineage,
  openClaude,
  planOf,
  planVersionOf,
  progress,
  savedFor,
  sessionName,
  sessionsOf,
  stageNamed,
  stageSession,
  stagesOf,
  staleBy,
  stepOf,
} from "../../projections/issuesSelectors.ts";
import {
  isAgentStage,
  isApproval,
  isCommandStage,
  isCommitStage,
  isMergeStage,
  isRetryable,
  isScreenshotsStage,
  type ApprovalType,
  type ClaudeOptions,
  type Effort,
  type Model,
  type Page,
  type PermissionMode,
  type ScenarioScreenshots,
  type Sketches,
  type Workflow,
  type WorkflowStage,
} from "../../events/schema.ts";
import { Button } from "./components/ui/button.tsx";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "./components/ui/dialog.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./components/ui/dropdown-menu.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./components/ui/select.tsx";
import { RadioGroup, RadioGroupItem } from "./components/ui/radio-group.tsx";
import { Switch } from "./components/ui/switch.tsx";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "./components/ui/tabs.tsx";
import { Textarea } from "./components/ui/textarea.tsx";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "./components/ui/tooltip.tsx";
import { promptOf } from "./issueMarkdown.ts";
import { lineDiff, type DiffLine } from "./lineDiff.ts";
import { MarkdownEditor } from "./MarkdownEditor.tsx";
import { MarkdownView } from "./MarkdownView.tsx";
import { useCommands, useStore } from "./store.ts";
import { DOT, statusLabel, vscodeUrl, type Shade } from "./view.ts";

const Sketch = lazy(() => import("./Sketch.tsx"));

const LABELS: Record<Page, string> = { issue: "Issue", stage: "Stage" };

interface Spot {
  page: "stage";
  stage: string;
}

type NavSpot = Spot | { page: "issue"; stage?: undefined };

const sameSpot = (a: Spot | undefined, b: Spot) => a?.stage === b.stage;

const spotsOf = (issue: Issue): Spot[] =>
  stagesOf(issue).map(({ name }): Spot => ({ page: "stage", stage: name }));

const pageOf = (stage: string | undefined): { page: Page; stage?: string } =>
  stage === undefined ? { page: "issue" } : { page: "stage", stage };

type Picked = { page?: Page; stage?: string; session?: IssueStep };

function defaultPick(issue: Issue): Picked {
  if (issue.status === "new") {
    return { page: "issue" };
  }
  const merge = stagesOf(issue).find(isMergeStage)?.name;
  if (closedReason(issue) || issue.merge?.running) {
    return pageOf(merge);
  }
  const approval = awaitedApproval(issue);
  if (approval !== undefined) {
    return { page: "stage", stage: approval };
  }
  if (progress(issue) === "done") {
    return pageOf(merge ?? stagesOf(issue).find(isCommitStage)?.name);
  }
  const at = atStep(issue);
  const serving =
    at?.status === "running"
      ? issue.steps.find(({ stepId }) => stepId === at.session)
      : undefined;
  if (serving) {
    return { session: serving };
  }
  if (at?.kind === "agent") {
    return { session: at };
  }
  return pageOf(stageNamed(issue, at?.step)?.name ?? issue.next);
}

const MODELS: Record<Model, string> = {
  fable: "Fable",
  opus: "Opus",
  sonnet: "Sonnet",
  haiku: "Haiku",
};

const EFFORTS: Record<Effort, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
};

const PERMISSION_MODES: Record<PermissionMode, string> = {
  manual: "Manual",
  acceptEdits: "Accept edits",
  auto: "Auto",
  plan: "Plan",
  dontAsk: "Don't ask",
  bypassPermissions: "Bypass permissions",
};

const setByEveryAgent = (
  stages: readonly WorkflowStage[],
  option: "model" | "effort",
) =>
  stages.length > 0 &&
  stages.every(
    (stage) => !isAgentStage(stage) || stage.claude?.[option] !== undefined,
  );

function Choice<T extends string>({
  name,
  labels,
  value,
  optional = true,
  empty = "Default",
  onChange,
}: {
  name: string;
  labels: Record<T, string>;
  value: T | undefined;
  optional?: boolean;
  empty?: string;
  onChange: (value: T | undefined) => void;
}) {
  return (
    <Select
      items={labels}
      value={value ?? null}
      onValueChange={(next: T | null) => onChange(next ?? undefined)}
    >
      <SelectTrigger
        size="sm"
        aria-label={name}
        className="border-0 bg-transparent px-2 text-xs font-normal text-foreground hover:bg-muted"
      >
        <SelectValue placeholder={name} />
      </SelectTrigger>
      <SelectContent align="start" alignItemWithTrigger={false}>
        {optional && <SelectItem value={null}>{empty}</SelectItem>}
        {(Object.keys(labels) as T[]).map((key) => (
          <SelectItem key={key} value={key}>
            {labels[key]}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

const AUTOSAVE_MS = 500;

const NO_WORKFLOWS: Workflow[] = [];

function Prompt({ issue }: { issue: Issue }) {
  const { SetupWorktree, WriteIssue } = useCommands();
  const last = useStore((state) => state.claude);
  const lastWorkflow = useStore((state) => state.workflow);
  const workflows =
    useStore((state) => state.repository?.workflows) ?? NO_WORKFLOWS;
  const [markdown, setMarkdown] = useState(() => issue.prompt);
  const [claude, setClaude] = useState<ClaudeOptions>(last);
  const [picked, setPicked] = useState(lastWorkflow);
  const workflow = workflows.find(({ id }) => id === picked) ?? workflows[0];
  const stages = workflow?.stages ?? [];
  const names = Object.fromEntries(workflows.map(({ id, name }) => [id, name]));
  const [source, setSource] = useState(false);
  const sourceRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const field = sourceRef.current;
    if (!source || !field) {
      return;
    }
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }, [source]);
  const choose = (change: Partial<ClaudeOptions>) =>
    setClaude({ ...claude, ...change });
  const unsaved = useRef<{
    markdown: string;
    timer: ReturnType<typeof setTimeout>;
  }>(undefined);
  const { issueNum } = issue;
  const save = (written: string) =>
    WriteIssue({ issueNum, prompt: promptOf(written) });
  const cancel = () => {
    if (unsaved.current) {
      clearTimeout(unsaved.current.timer);
    }
    unsaved.current = undefined;
  };
  const change = (next: string) => {
    setMarkdown(next);
    if (promptOf(markdown) === promptOf(next)) {
      return;
    }
    cancel();
    unsaved.current = {
      markdown: next,
      timer: setTimeout(() => {
        unsaved.current = undefined;
        save(next);
      }, AUTOSAVE_MS),
    };
  };
  useEffect(
    () => () => {
      if (unsaved.current) {
        save(unsaved.current.markdown);
      }
      cancel();
    },
    [issueNum],
  );
  const prompt = promptOf(markdown);
  const startable = issue.status === "new";
  const ready = startable && Boolean(issue.title.trim() || prompt.trim());
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready) {
      return;
    }
    cancel();
    SetupWorktree({ issueNum, prompt, claude, workflow: workflow?.id });
  };
  return (
    <form
      aria-label="Issue"
      className="flex min-h-0 flex-1 flex-col gap-3"
      onSubmit={submit}
    >
      <div className="issue-editor flex min-h-0 flex-1 flex-col overflow-y-auto">
        {source ? (
          <textarea
            ref={sourceRef}
            aria-label="Markdown"
            className="block h-full min-h-full w-full resize-none bg-transparent font-mono text-sm outline-none"
            value={markdown}
            spellCheck={false}
            onChange={(event) => change(event.target.value)}
          />
        ) : (
          <MarkdownEditor key={issueNum} value={markdown} onChange={change} />
        )}
      </div>
      <div className="flex items-center gap-1">
        <div className="mr-auto flex gap-1">
          <Button
            type="button"
            size="sm"
            variant={source ? "ghost" : "secondary"}
            aria-pressed={!source}
            onClick={() => setSource(false)}
          >
            Rendered
          </Button>
          <Button
            type="button"
            size="sm"
            variant={source ? "secondary" : "ghost"}
            aria-pressed={source}
            onClick={() => setSource(true)}
          >
            Markdown
          </Button>
        </div>
        {startable && (
          <>
            {workflow && (
              <Choice
                name="Workflow"
                labels={names}
                value={workflow.id}
                optional={false}
                onChange={setPicked}
              />
            )}
            {!setByEveryAgent(stages, "model") && (
              <Choice
                name="Model"
                labels={MODELS}
                value={claude.model}
                onChange={(model) => choose({ model })}
              />
            )}
            {!setByEveryAgent(stages, "effort") && (
              <Choice
                name="Effort"
                labels={EFFORTS}
                value={claude.effort}
                onChange={(effort) => choose({ effort })}
              />
            )}
            <Choice
              name="Permissions"
              labels={PERMISSION_MODES}
              value={claude.permissionMode}
              onChange={(permissionMode) => choose({ permissionMode })}
            />
            <Button
              type="submit"
              size="sm"
              disabled={!ready || SetupWorktree.isInFlight}
            >
              {SetupWorktree.isInFlight && (
                <LoaderIcon className="animate-spin" />
              )}
              Start
            </Button>
          </>
        )}
      </div>
    </form>
  );
}

function Shell({
  label,
  runId,
  tools,
  actions,
  children,
}: {
  label: string;
  runId?: string;
  tools?: ReactNode;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const command = useStore((state) =>
    runId ? state.runs[runId]?.command : undefined,
  );
  return (
    <section
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-3"
      aria-label={label}
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
        {children}
      </div>
      <div className="flex shrink-0 items-center justify-end gap-2 empty:hidden">
        {(command || tools) && (
          <div className="mr-auto flex items-center gap-1">
            {command && <CliCommand command={command} />}
            {tools}
          </div>
        )}
        {actions}
      </div>
    </section>
  );
}

function CliCommand({ command }: { command: string }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            className="font-normal text-muted-foreground"
          />
        }
      >
        <TerminalIcon />
        CLI command
      </TooltipTrigger>
      <TooltipContent side="top" align="start" className="max-w-2xl">
        <code className="font-mono break-all">{command}</code>
      </TooltipContent>
    </Tooltip>
  );
}

function RunChanges({
  issue,
  runId,
}: {
  issue: Issue;
  runId: string | undefined;
}) {
  const changes = issue.turns.find((turn) => turn.runId === runId)?.changes;
  if (!changes) {
    return null;
  }
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            className="font-normal text-muted-foreground"
          />
        }
      >
        <FileDiffIcon />
        {changes.split("\n").at(-1)?.trim()}
      </TooltipTrigger>
      <TooltipContent side="top" align="start" className="max-w-2xl">
        <pre className="m-0 font-mono whitespace-pre">{changes}</pre>
      </TooltipContent>
    </Tooltip>
  );
}

function IssuePage({ issue }: { issue: Issue }) {
  return (
    <Shell label={LABELS.issue}>
      {!closedReason(issue) ? (
        <Prompt key={issue.issueNum} issue={issue} />
      ) : (
        <pre className="m-0 font-sans text-sm whitespace-pre-wrap">
          {issue.prompt.trimEnd()}
        </pre>
      )}
    </Shell>
  );
}

function Terminal({
  runId,
  start,
  starting = false,
  disabledReason,
  label = "Start",
}: {
  runId: string | undefined;
  start?: () => void;
  starting?: boolean;
  disabledReason?: string;
  label?: string;
}) {
  const run = useStore((state) => (runId ? state.runs[runId] : undefined));
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg bg-[#282c34] p-1.5 [&_.xterm]:h-full [&>.terminal]:min-h-0 [&>.terminal]:flex-1">
      {runId && run ? (
        <SessionTerminal runId={runId} running={run.running} />
      ) : (
        <div className="flex flex-1 items-center justify-center">
          {start && (
            <button
              type="button"
              className="rounded-full p-4 text-white/50 outline-none transition-colors hover:text-white focus-visible:ring-2 focus-visible:ring-white/50 disabled:pointer-events-none disabled:opacity-50"
              aria-label={label}
              title={disabledReason ?? label}
              disabled={starting || Boolean(disabledReason)}
              onClick={start}
            >
              {starting ? (
                <LoaderIcon className="size-16 animate-spin" />
              ) : (
                <PlayIcon className="size-16" />
              )}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Output({ output }: { output: string }) {
  return (
    <pre className="m-0 max-h-40 shrink-0 overflow-auto rounded-md bg-muted px-3 py-2 font-mono text-xs whitespace-pre-wrap">
      {output}
    </pre>
  );
}

function Action({
  busy,
  disabled,
  icon,
  children,
  ...props
}: ComponentProps<typeof Button> & { busy: boolean; icon?: ReactNode }) {
  return (
    <Button disabled={disabled || busy} {...props}>
      {busy ? <LoaderIcon className="animate-spin" /> : icon}
      {children}
    </Button>
  );
}

function Controls({
  runId,
  start,
  restart,
  starting,
  restarting = false,
  disabledReason,
  prominent = true,
  label = "Start",
}: {
  runId: string | undefined;
  start?: () => void;
  restart?: () => void;
  starting: boolean;
  restarting?: boolean;
  disabledReason?: string;
  prominent?: boolean;
  label?: string;
}) {
  const { StopRuns } = useCommands();
  if (runId) {
    return (
      <>
        <Action
          variant="outline"
          icon={<SquareIcon />}
          busy={StopRuns.isInFlight}
          onClick={() => StopRuns({ runIds: [runId] })}
        >
          Stop
        </Action>
        {restart && (
          <Action
            variant="outline"
            icon={<RotateCwIcon />}
            busy={restarting}
            onClick={restart}
          >
            Restart
          </Action>
        )}
      </>
    );
  }
  if (!start) {
    return null;
  }
  return (
    <Action
      variant={prominent ? "default" : "outline"}
      icon={<PlayIcon />}
      busy={starting || restarting}
      disabled={Boolean(disabledReason)}
      title={disabledReason}
      onClick={start}
    >
      {label}
    </Action>
  );
}

function Next({ issue, step }: { issue: Issue; step: IssueStep | undefined }) {
  const { RunStage, SelectIssue } = useCommands();
  const next = stageNamed(issue, issue.next);
  if (!next || !step || step.stepId !== issue.at || step.status === "running") {
    return null;
  }
  const { issueNum } = issue;
  const stage = next.name;
  const variant = step.status === "failed" ? "outline" : "default";
  if (!isAgentStage(next) && !isCommandStage(next)) {
    return (
      <Button
        variant={variant}
        onClick={() => SelectIssue({ issueNum, page: "stage", stage })}
      >
        Next: {labelOf(stage)}
      </Button>
    );
  }
  const disabledReason = closedReason(issue);
  return (
    <Action
      variant={variant}
      busy={RunStage.isInFlight}
      disabled={Boolean(disabledReason)}
      title={disabledReason}
      onClick={() => RunStage({ issueNum, stage })}
    >
      Next: {labelOf(stage)}
    </Action>
  );
}

function SessionMenu({
  issue,
  label,
  busy,
  disabledReason,
  prominent = true,
  onPick,
}: {
  issue: Issue;
  label: string;
  busy: boolean;
  disabledReason?: string;
  prominent?: boolean;
  onPick: (session: IssueStep | undefined) => void;
}) {
  const sessions = sessionsOf(issue);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant={prominent ? "default" : "outline"}
            disabled={busy || Boolean(disabledReason)}
            title={disabledReason}
          />
        }
      >
        {busy && <LoaderIcon className="animate-spin" />}
        {label}
        <ChevronDownIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {sessions.map((session) => {
          const unavailable = !session.sessionId
            ? "Claude has not started in this session."
            : openClaude(session)
              ? "Claude is still working in this session."
              : undefined;
          return (
            <DropdownMenuItem
              key={session.stepId}
              disabled={Boolean(unavailable)}
              title={unavailable}
              onClick={() => onPick(session)}
            >
              {sessionName(issue, session)}
            </DropdownMenuItem>
          );
        })}
        {sessions.length > 0 && <DropdownMenuSeparator />}
        <DropdownMenuItem onClick={() => onPick(undefined)}>
          New session
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SendToClaude({ issue, name }: { issue: Issue; name: string }) {
  const { RunIssueSession } = useCommands();
  const failed = stepOf(issue, name);
  if (
    failed?.status !== "failed" ||
    failed.exit?.stopped ||
    failed.output === undefined
  ) {
    return null;
  }
  const { issueNum } = issue;
  const failure = { stage: name, output: failed.output };
  const send = (session: IssueStep | undefined) => {
    const resumed = session?.sessionId
      ? {
          session: { stepId: session.stepId, sessionId: session.sessionId },
          claude: session.claude,
        }
      : {};
    RunIssueSession({ issueNum, ...resumed, failure });
  };
  return (
    <SessionMenu
      issue={issue}
      label="Fix in session"
      busy={RunIssueSession.isInFlight}
      disabledReason={closedReason(issue)}
      onPick={send}
    />
  );
}

const CLAUDE_ICON = new URL("./claude.svg", import.meta.url).href;

const agentStatus = (running: boolean) => (running ? "Running" : "Idle");

function AgentStatus({
  running,
  alt = "",
  className,
}: {
  running: boolean;
  alt?: string;
  className?: string;
}) {
  return (
    <img
      src={CLAUDE_ICON}
      alt={alt}
      className={cn(
        running && "animate-blink motion-reduce:animate-none",
        className,
      )}
    />
  );
}

function useRunStage(issueNum: number, stage: string) {
  const { RunStage, SelectIssue } = useCommands();
  const run = (session?: "new") => {
    SelectIssue({ issueNum, page: "stage", stage });
    RunStage({ issueNum, stage, session });
  };
  return { run, busy: RunStage.isInFlight };
}

const timeOf = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });

const sessionFor = (
  issue: Issue,
  step: IssueStep | undefined,
): IssueStep | undefined =>
  step?.kind === "agent"
    ? step
    : issue.steps.find(({ stepId }) => stepId === step?.session);

const changedIn = (issue: Issue, step: IssueStep): string | undefined =>
  step.kind === "agent"
    ? step.runId
    : issue.turns.findLast((turn) => turn.forStep === step.stepId)?.runId;

const ENDED: Record<"done" | "failed" | "skipped", string> = {
  done: "Completed",
  failed: "Failed",
  skipped: "Skipped",
};

function OpenSession({
  issue,
  session,
}: {
  issue: Issue;
  session: IssueStep | undefined;
}) {
  const { SelectIssue } = useCommands();
  if (!session) {
    return null;
  }
  return (
    <Button
      variant="outline"
      size="sm"
      onClick={() =>
        SelectIssue({ issueNum: issue.issueNum, stepId: session.stepId })
      }
    >
      <TerminalIcon />
      Open session
    </Button>
  );
}

function StageState({
  issue,
  step,
}: {
  issue: Issue;
  step: IssueStep | undefined;
}) {
  if (!step || step.status === "pending") {
    return (
      <p className="m-0 text-muted-foreground">
        Claude has not worked on this stage yet.
      </p>
    );
  }
  const session = sessionFor(issue, step);
  const where = session && ` in ${sessionName(issue, session)}`;
  if (step.status === "running") {
    return (
      <div className="flex items-center gap-2">
        <AgentStatus running className="size-4" />
        <p className="m-0">In progress{where}</p>
        <OpenSession issue={issue} session={session} />
      </div>
    );
  }
  const stale = step.kind === "agent" ? staleBy(issue, step) : undefined;
  return (
    <>
      <div className="flex items-center gap-2">
        <AgentStatus running={false} className="size-4" />
        <p className="m-0">
          {ENDED[step.status]}
          {where}
          {step.endedAt && (
            <>
              {" "}
              at <time dateTime={step.endedAt}>{timeOf(step.endedAt)}</time>
            </>
          )}
        </p>
        <OpenSession issue={issue} session={session} />
        <RunChanges issue={issue} runId={changedIn(issue, step)} />
      </div>
      {step.kind === "commit" && step.status === "skipped" && (
        <p className="m-0 text-muted-foreground">
          There was nothing to commit or rebase.
        </p>
      )}
      {step.sha && (
        <p className="m-0 text-muted-foreground">
          Committed{" "}
          <code className="font-mono text-xs">{step.sha.slice(0, 7)}</code>
        </p>
      )}
      {stale && (
        <p className="m-0 text-muted-foreground">
          Stale: {sessionName(issue, stale)} changed the code after this
          session.
        </p>
      )}
    </>
  );
}

function RunAgain({
  issue,
  stage,
  step,
  session,
}: {
  issue: Issue;
  stage: string;
  step: IssueStep | undefined;
  session: IssueStep | undefined;
}) {
  const { run, busy } = useRunStage(issue.issueNum, stage);
  const found = stageNamed(issue, stage);
  if (step?.status === "running") {
    return null;
  }
  const closed = closedReason(issue);
  if (!step) {
    return (
      <Action
        icon={<PlayIcon />}
        busy={busy}
        disabled={Boolean(closed)}
        title={closed}
        onClick={() => run()}
      >
        Start
      </Action>
    );
  }
  if (!found || !isRetryable(found)) {
    return null;
  }
  const disabledReason =
    closed ??
    (openClaude(session)
      ? "Claude is still working in this session."
      : undefined);
  return (
    <div className="flex">
      <Action
        variant="outline"
        className="rounded-r-none"
        icon={<RotateCwIcon />}
        busy={busy}
        disabled={Boolean(disabledReason)}
        title={disabledReason}
        onClick={() => run()}
      >
        Run again
      </Action>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="outline"
              size="icon"
              className="rounded-l-none border-l-0"
              aria-label="Run options"
              disabled={busy || Boolean(closed)}
            />
          }
        >
          <ChevronDownIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={() => run("new")}>
            Run in new session
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

const DIFF_LINE: Record<
  DiffLine["change"],
  { sign: string; className?: string }
> = {
  kept: { sign: " ", className: "text-muted-foreground" },
  added: { sign: "+", className: "bg-done/10 text-done" },
  removed: { sign: "−", className: "bg-destructive/10 text-destructive" },
};

interface Version {
  time: string;
  text: string;
}

function Update({
  noun,
  before,
  version,
}: {
  noun: string;
  before: string | undefined;
  version: Version;
}) {
  const lines: DiffLine[] =
    before === undefined
      ? version.text.split("\n").map((text) => ({ change: "added", text }))
      : lineDiff(before, version.text);
  const added = lines.filter(({ change }) => change === "added").length;
  const removed = lines.filter(({ change }) => change === "removed").length;
  return (
    <li>
      <details>
        <summary className="cursor-pointer">
          {noun} {before === undefined ? "created" : "updated"} at{" "}
          <time dateTime={version.time}>{timeOf(version.time)}</time>{" "}
          <span className="font-mono text-xs tabular-nums">
            <span className="text-done">+{added}</span>{" "}
            <span className="text-destructive">−{removed}</span>
          </span>
        </summary>
        <pre className="m-0 mt-1 max-h-80 overflow-auto rounded-md bg-muted py-2 font-mono text-xs">
          {lines.map(({ change, text }, at) => (
            <div
              key={at}
              className={cn(
                "px-3 whitespace-pre-wrap",
                DIFF_LINE[change].className,
              )}
            >
              {DIFF_LINE[change].sign} {text}
            </div>
          ))}
        </pre>
      </details>
    </li>
  );
}

function UpdateLog({ noun, versions }: { noun: string; versions: Version[] }) {
  if (versions.length === 0) {
    return null;
  }
  return (
    <section aria-label={`${noun} updates`} className="flex flex-col gap-1">
      <h3 className="m-0 text-sm font-medium">{noun} updates</h3>
      <ol className="m-0 flex list-none flex-col gap-1 p-0">
        {versions.map((version, at) => (
          <Update
            key={version.time}
            noun={noun}
            before={versions[at - 1]?.text}
            version={version}
          />
        ))}
      </ol>
    </section>
  );
}

function SavedLog({ issue, stage }: { issue: Issue; stage: string }) {
  switch (savedFor(issue, stage)) {
    case "plan":
      return (
        <UpdateLog
          noun="Plan"
          versions={issue.plans.map(({ time, plan }) => ({ time, text: plan }))}
        />
      );
    case "markdown":
      return (
        <UpdateLog
          noun="Document"
          versions={issue.documents.map(({ time, markdown }) => ({
            time,
            text: markdown,
          }))}
        />
      );
    case undefined:
      return null;
  }
}

function SessionStagePage({ issue, stage }: { issue: Issue; stage: string }) {
  const step = stepOf(issue, stage);
  const session = sessionFor(issue, step);
  return (
    <Shell
      label={labelOf(stage)}
      actions={
        <>
          <RunAgain issue={issue} stage={stage} step={step} session={session} />
          <Next issue={issue} step={step} />
        </>
      }
    >
      <StageState issue={issue} step={step} />
      <Failure step={step} />
      <SavedLog issue={issue} stage={stage} />
    </Shell>
  );
}

function LastMessage({
  markdown,
  sketches,
  reviewed,
  label,
  working,
  missing,
}: {
  markdown: string | undefined;
  sketches?: Sketches;
  reviewed: IssueStep | undefined;
  label: string;
  working: boolean;
  missing?: string;
}) {
  if (markdown) {
    return (
      <section
        aria-label={label}
        className="markdown-view min-h-0 flex-1 overflow-y-auto"
      >
        <MarkdownView markdown={markdown} sketches={sketches} />
      </section>
    );
  }
  if (reviewed?.status === "done" || reviewed?.status === "skipped") {
    return missing ? (
      <p className="m-0 text-muted-foreground">{missing}</p>
    ) : null;
  }
  return (
    <p className="m-0 text-muted-foreground">
      {working
        ? `Claude is still working on the ${label.toLowerCase()}.`
        : `The ${label.toLowerCase()} stage has not finished.`}
    </p>
  );
}

function Feedback({
  issue,
  reviewed,
  label,
  working,
  children,
}: {
  issue: Issue;
  reviewed: IssueStep;
  label: string;
  working: boolean;
  children: ReactNode;
}) {
  const { RunIssueSession } = useCommands();
  const [feedback, setFeedback] = useState("");
  const { issueNum } = issue;
  const send = (event: FormEvent) => {
    event.preventDefault();
    const prompt = feedback.trim();
    if (!reviewed.sessionId || !prompt) {
      return;
    }
    const { stepId, sessionId, claude } = reviewed;
    RunIssueSession({
      issueNum,
      session: { stepId, sessionId },
      claude,
      prompt,
    });
    setFeedback("");
  };
  return (
    <form
      aria-label="Feedback"
      className="flex flex-1 flex-col gap-2"
      onSubmit={send}
    >
      <Textarea
        aria-label="Feedback"
        placeholder={`What should change in the ${label.toLowerCase()}?`}
        value={feedback}
        onChange={(event) => setFeedback(event.target.value)}
      />
      <div className="flex justify-end gap-2">
        {feedback.trim() ? (
          <Action
            type="submit"
            busy={RunIssueSession.isInFlight}
            disabled={working || Boolean(closedReason(issue))}
          >
            Send feedback
          </Action>
        ) : (
          children
        )}
      </div>
    </form>
  );
}

function ReviewDetails({ issue }: { issue: Issue }) {
  const missing = useMissingWorktree(issue);
  const { issueNum, worktree } = issue;
  const sha = stepOf(issue, "commit")?.sha;
  if (missing || !worktree) {
    return missing;
  }
  return (
    <>
      <div className="flex items-center gap-2 text-muted-foreground">
        <code className="min-w-0 truncate font-mono text-xs">{worktree}</code>
        <DiffStat issueNum={issueNum} />
        <RefreshDiff issueNum={issueNum} />
      </div>
      {sha && (
        <p className="m-0 text-muted-foreground">
          Committed <code className="font-mono text-xs">{sha.slice(0, 7)}</code>
        </p>
      )}
      <div>
        <Button variant="outline" render={<a href={vscodeUrl(worktree)} />}>
          Open in VS Code
        </Button>
      </div>
    </>
  );
}

function Screenshot({
  issueNum,
  file,
  alt,
}: {
  issueNum: number;
  file: string;
  alt: string;
}) {
  const { LoadScreenshot } = useCommands();
  const url = useStore((state) => state.screenshots[issueNum]?.images[file]);
  const loaded = url !== undefined;
  useEffect(() => {
    if (!loaded) {
      LoadScreenshot({ issueNum, file });
    }
  }, [LoadScreenshot, issueNum, file, loaded]);
  return (
    <div className="flex min-h-0 min-w-0 flex-1 items-start overflow-auto rounded-lg border bg-muted">
      {url && <img src={url} alt={alt} className="max-w-full" />}
    </div>
  );
}

const scenarioTitle = (name: string) => name.replaceAll("-", " ");

function Screenshots({
  issueNum,
  scenarios,
  message,
}: {
  issueNum: number;
  scenarios: ScenarioScreenshots[];
  message: string | undefined;
}) {
  const [picked, setPicked] = useState<string>();
  const saved = scenarios.flatMap(({ name, screenshots }) =>
    screenshots.map((screenshot) => ({
      ...screenshot,
      scenario: scenarioTitle(name),
    })),
  );
  const shown = saved.find(({ file }) => file === picked) ?? saved[0];
  if (!shown) {
    return (
      <>
        <p className="m-0 text-muted-foreground">
          The worktree holds no screenshots.
        </p>
        {message && (
          <section aria-label="Screenshots message" className="markdown-view">
            <MarkdownView markdown={message} />
          </section>
        )}
      </>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 gap-4">
      <div className="no-scrollbar flex w-64 shrink-0 flex-col gap-3 overflow-y-auto">
        {scenarios.map(({ directory, name, screenshots }) => (
          <section
            key={directory}
            aria-label={scenarioTitle(name)}
            className="flex flex-col gap-1"
          >
            <h3 className="m-0 text-sm font-medium" title={directory}>
              {scenarioTitle(name)}
            </h3>
            <ol className="m-0 flex list-none flex-col p-0">
              {screenshots.map(({ command, file }, at) => (
                <li key={file}>
                  <button
                    type="button"
                    className={cn(
                      "flex h-7 w-full items-center gap-2 rounded-lg px-2 text-left outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring",
                      file === shown.file && "bg-muted hover:bg-muted",
                    )}
                    aria-current={file === shown.file ? "true" : undefined}
                    onClick={() => setPicked(file)}
                  >
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {at + 1}
                    </span>
                    <span className="truncate">{labelOf(command)}</span>
                  </button>
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>
      <Screenshot
        issueNum={issueNum}
        file={shown.file}
        alt={`${shown.scenario}: ${labelOf(shown.command)}`}
      />
    </div>
  );
}

type ReviewTab = "screenshots" | "files" | "preview";

const REVIEW_PANEL = "flex min-h-0 flex-col gap-3";

function Review({ issue, preview }: { issue: Issue; preview: boolean }) {
  const { LoadDiff, LoadScreenshots } = useCommands();
  const { issueNum, worktree } = issue;
  const scenarios = useStore((state) => state.screenshots[issueNum]?.scenarios);
  const recorded = issue.steps.findLast((step) => step.kind === "screenshots");
  const recordedAt = recorded?.endedAt;
  const [picked, setPicked] = useState<ReviewTab>();
  useEffect(() => {
    if (worktree) {
      LoadDiff({ issueNum });
    }
  }, [LoadDiff, issueNum, worktree]);
  useEffect(() => {
    if (worktree) {
      LoadScreenshots({ issueNum });
    }
  }, [LoadScreenshots, issueNum, worktree, recordedAt]);
  const tab = picked ?? (scenarios?.length === 0 ? "files" : "screenshots");
  return (
    <Tabs value={tab} onValueChange={setPicked} className="min-h-0 flex-1">
      <TabsList>
        <TabsTrigger value="screenshots">Screenshots</TabsTrigger>
        <TabsTrigger value="files">Files</TabsTrigger>
        {preview && <TabsTrigger value="preview">Preview</TabsTrigger>}
      </TabsList>
      <TabsContent value="screenshots" className={REVIEW_PANEL}>
        {scenarios && (
          <Screenshots
            issueNum={issueNum}
            scenarios={scenarios}
            message={recorded?.message}
          />
        )}
      </TabsContent>
      <TabsContent value="files" className={REVIEW_PANEL}>
        <ReviewDetails issue={issue} />
      </TabsContent>
      {preview && (
        <TabsContent value="preview" className={REVIEW_PANEL}>
          <PreviewPanel issue={issue} />
        </TabsContent>
      )}
    </Tabs>
  );
}

function SketchReview({
  issue,
  reviewed,
  label,
  working,
}: {
  issue: Issue;
  reviewed: IssueStep | undefined;
  label: string;
  working: boolean;
}) {
  const [tab, setTab] = useState<"sketch" | "plan">("sketch");
  return (
    <Tabs value={tab} onValueChange={setTab} className="min-h-0 flex-1">
      <TabsList>
        <TabsTrigger value="sketch">Sketch</TabsTrigger>
        <TabsTrigger value="plan">Plan</TabsTrigger>
      </TabsList>
      <TabsContent value="sketch" className={REVIEW_PANEL}>
        {issue.slides.length > 0 ? (
          <Suspense>
            <Sketch slides={issue.slides} />
          </Suspense>
        ) : (
          <LastMessage
            markdown={undefined}
            reviewed={reviewed}
            label={label}
            working={working}
            missing="Claude has not drawn a sketch. Ask for one below."
          />
        )}
      </TabsContent>
      <TabsContent value="plan" className={REVIEW_PANEL}>
        <LastMessage
          markdown={planOf(issue)}
          sketches={planVersionOf(issue)?.sketches}
          reviewed={reviewed}
          label="Plan"
          working={working}
          missing="There is no plan."
        />
      </TabsContent>
    </Tabs>
  );
}

function ApprovalPage({
  issue,
  stage,
  type,
  preview,
}: {
  issue: Issue;
  stage: string;
  type: ApprovalType;
  preview?: string;
}) {
  const { ApproveStage } = useCommands();
  const before = stagesOf(issue).find(
    ({ onSuccess }) => onSuccess === stage,
  )?.name;
  const reviewed = before === undefined ? undefined : stepOf(issue, before);
  const label = before === undefined ? "previous" : labelOf(before);
  const working =
    reviewed?.status === "running" || openClaude(reviewed) !== undefined;
  const pending = awaitedApproval(issue) === stage;
  const approved = !pending && stepOf(issue, stage)?.status === "done";
  const plan = type === "plan";
  const sketch = type === "sketch";
  const written = type === "markdown";
  const saved = documentOf(issue);
  const disabledReason =
    closedReason(issue) ??
    (pending
      ? undefined
      : `The ${label.toLowerCase()} stage has not finished.`) ??
    ((plan || sketch) && planOf(issue) === undefined
      ? "There is no plan to approve."
      : undefined) ??
    (sketch && issue.slides.length === 0
      ? "There is no sketch to approve."
      : undefined) ??
    (written && saved === undefined
      ? "There is no document to approve."
      : undefined);
  const { issueNum } = issue;
  const approve = approved ? (
    <p className="m-0 text-muted-foreground">Approved</p>
  ) : (
    <Action
      type="button"
      icon={<CheckIcon />}
      busy={ApproveStage.isInFlight}
      disabled={Boolean(disabledReason)}
      title={disabledReason}
      onClick={() => ApproveStage({ issueNum, stage })}
    >
      Approve
    </Action>
  );
  return (
    <Shell
      label={labelOf(stage)}
      actions={
        (plan || sketch || written) && !approved && reviewed?.sessionId ? (
          <Feedback
            issue={issue}
            reviewed={reviewed}
            label={label}
            working={working}
          >
            {approve}
          </Feedback>
        ) : (
          approve
        )
      }
    >
      {type === "review" ? (
        <Review issue={issue} preview={Boolean(preview)} />
      ) : sketch ? (
        <SketchReview
          issue={issue}
          reviewed={reviewed}
          label={label}
          working={working}
        />
      ) : (
        <LastMessage
          markdown={
            plan ? planOf(issue) : written ? saved?.markdown : reviewed?.message
          }
          sketches={
            plan
              ? planVersionOf(issue)?.sketches
              : written
                ? saved?.sketches
                : undefined
          }
          reviewed={reviewed}
          label={label}
          working={working}
          missing={
            plan
              ? "Claude has not saved a plan. Ask for one below."
              : written
                ? "Claude has not saved a document. Ask for one below."
                : undefined
          }
        />
      )}
    </Shell>
  );
}

function StagePage({ issue, stage }: { issue: Issue; stage: string }) {
  const found = stageNamed(issue, stage);
  if (!found) {
    return null;
  }
  if (isApproval(found)) {
    return (
      <ApprovalPage
        issue={issue}
        stage={stage}
        type={found.approval ?? "default"}
        preview={found.preview}
      />
    );
  }
  if (
    isAgentStage(found) ||
    isCommitStage(found) ||
    isScreenshotsStage(found)
  ) {
    return <SessionStagePage issue={issue} stage={stage} />;
  }
  if (isMergeStage(found)) {
    return <MergePage issue={issue} stage={stage} />;
  }
  return <StepPanel issue={issue} name={stage} />;
}

function SessionControls({
  issue,
  session,
  resumeLabel,
}: {
  issue: Issue;
  session: IssueStep;
  resumeLabel?: string;
}) {
  const { RunIssueSession, RestartSession } = useCommands();
  const ref = { issueNum: issue.issueNum, stepId: session.stepId };
  const { sessionId, claude } = session;
  const open = openClaude(session);
  const busy =
    closedReason(issue) !== undefined && session.status !== "running";
  const resumable = sessionId !== undefined && !open && !busy;
  const resume = () => {
    if (sessionId) {
      RunIssueSession({
        issueNum: ref.issueNum,
        session: { stepId: ref.stepId, sessionId },
        claude,
        prompt: "",
      });
    }
  };
  const restart = () => {
    if (sessionId && open) {
      RestartSession({ ...ref, sessionId, claude, runIds: [open] });
    }
  };
  return (
    <Controls
      runId={sessionId && open}
      start={resumable ? resume : undefined}
      restart={restart}
      starting={RunIssueSession.isInFlight}
      restarting={RestartSession.isInFlight}
      prominent={session.status !== "done"}
      label={resumeLabel}
    />
  );
}

function SessionPanel({
  issue,
  session,
}: {
  issue: Issue;
  session: IssueStep;
}) {
  return (
    <Shell
      label={sessionName(issue, session)}
      runId={session.runId}
      tools={<RunChanges issue={issue} runId={session.runId} />}
      actions={
        <>
          <SessionControls issue={issue} session={session} />
          <Next issue={issue} step={session} />
        </>
      }
    >
      {!session.runId && <Failure step={session} />}
      <Terminal runId={session.runId} />
    </Shell>
  );
}

const statusOf = (step: IssueStep | undefined): StepStatus =>
  step?.status ?? "pending";

function Failure({ step }: { step: IssueStep | undefined }) {
  if (
    !step?.output ||
    (step.status !== "failed" && step.status !== "pending")
  ) {
    return null;
  }
  return <Output output={step.output} />;
}

function StepPanel({ issue, name }: { issue: Issue; name: string }) {
  const { RunStage, RestartStep } = useCommands();
  const step = stepOf(issue, name);
  const { issueNum } = issue;
  const open = openClaude(step);
  const found = stageNamed(issue, name);
  const startable = !step || !found || isRetryable(found);
  const start = startable
    ? () => RunStage({ issueNum, stage: name })
    : undefined;
  const starting = RunStage.isInFlight || step?.status === "running";
  const disabledReason = closedReason(issue);
  return (
    <Shell
      label={labelOf(name)}
      runId={step?.runId}
      actions={
        <>
          <Controls
            runId={open}
            start={start}
            restart={
              startable
                ? () =>
                    open &&
                    RestartStep({ issueNum, step: name, runIds: [open] })
                : undefined
            }
            starting={starting}
            restarting={RestartStep.isInFlight}
            disabledReason={disabledReason}
            prominent={statusOf(step) === "pending"}
          />
          <SendToClaude issue={issue} name={name} />
          <Next issue={issue} step={step} />
        </>
      }
    >
      {!step?.runId && <Failure step={step} />}
      <Terminal
        runId={step?.runId}
        start={start}
        starting={starting}
        disabledReason={disabledReason}
      />
    </Shell>
  );
}

function useMissingWorktree(issue: Issue): ReactNode {
  const worktrees = useStore((state) => state.repository?.worktrees);
  const { worktree } = issue;
  if (!worktree) {
    return <p className="m-0 text-muted-foreground">Start the issue first.</p>;
  }
  if (worktrees && !worktrees.includes(worktree)) {
    return (
      <p className="m-0 text-muted-foreground">
        The worktree <code className="font-mono text-xs">{worktree}</code> is
        gone.
      </p>
    );
  }
  return undefined;
}

function DiffStat({ issueNum }: { issueNum: number }) {
  const diff = useStore((state) => state.diffs[issueNum]);
  if (!diff) {
    return null;
  }
  return (
    <span className="font-mono text-xs tabular-nums">
      <span className="text-done">+{diff.added}</span>{" "}
      <span className="text-destructive">−{diff.removed}</span>
    </span>
  );
}

function RefreshDiff({ issueNum }: { issueNum: number }) {
  const { LoadDiff } = useCommands();
  return (
    <Button
      variant="link"
      size="xs"
      className="h-auto p-0 font-normal text-muted-foreground"
      disabled={LoadDiff.isInFlight}
      onClick={() => LoadDiff({ issueNum })}
    >
      Refresh
    </Button>
  );
}

function PreviewPanel({ issue }: { issue: Issue }) {
  const { PreviewIssue } = useCommands();
  const missing = useMissingWorktree(issue);
  const { issueNum, preview } = issue;
  if (missing) {
    return null;
  }
  const start = () => PreviewIssue({ issueNum });
  const starting = PreviewIssue.isSending || Boolean(preview?.running);
  return (
    <section
      className="flex min-h-80 flex-1 flex-col gap-2"
      aria-label="Preview"
    >
      <div className="flex items-center gap-2">
        <Controls
          runId={preview?.running ? preview.runId : undefined}
          start={start}
          restart={start}
          starting={starting}
          prominent={false}
        />
      </div>
      <Terminal runId={preview?.runId} start={start} starting={starting} />
    </section>
  );
}

function MergePage({ issue, stage }: { issue: Issue; stage: string }) {
  const { RunStage } = useCommands();
  const missing = useMissingWorktree(issue);
  const { merge } = issue;
  const closed = Boolean(closedReason(issue));
  if (!closed && missing) {
    return <Shell label={labelOf(stage)}>{missing}</Shell>;
  }
  const start = () => RunStage({ issueNum: issue.issueNum, stage });
  const startable = !closed && !merge?.running;
  return (
    <Shell
      label={labelOf(stage)}
      runId={merge?.runId}
      actions={
        startable && (
          <Action busy={RunStage.isInFlight} onClick={start}>
            {merge ? "Rebase and merge again" : "Rebase and merge"}
          </Action>
        )
      }
    >
      <Terminal
        runId={merge?.runId}
        start={startable ? start : undefined}
        starting={RunStage.isInFlight}
        label="Rebase and merge"
      />
    </Shell>
  );
}

function StageItem({ issueNum, stage }: { issueNum: number; stage: string }) {
  const { run, busy } = useRunStage(issueNum, stage);
  return (
    <DropdownMenuItem disabled={busy} onClick={() => run()}>
      {labelOf(stage)}
    </DropdownMenuItem>
  );
}

function NewSessionItems({ issue }: { issue: Issue }) {
  const { OpenSession } = useCommands();
  const { issueNum } = issue;
  return (
    <>
      {stagesOf(issue)
        .filter(
          (stage) => isAgentStage(stage) && !stageSession(issue, stage.name),
        )
        .map(({ name }) => (
          <StageItem key={name} issueNum={issueNum} stage={name} />
        ))}
      <DropdownMenuItem
        disabled={OpenSession.isInFlight}
        onClick={() => OpenSession({ issueNum })}
      >
        Empty session
      </DropdownMenuItem>
    </>
  );
}

function NewSession({ issue }: { issue: Issue }) {
  const disabledReason =
    issue.status === "new" ? "Start the issue first." : closedReason(issue);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="New session"
            className="opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 data-[popup-open]:opacity-100"
            disabled={Boolean(disabledReason)}
            title={disabledReason}
          />
        }
      >
        <PlusIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <NewSessionItems issue={issue} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type Pick = { page?: Page; stage?: string; stepId?: string };

const DOT_X = 12;
const DOT_EDGE = DOT_X - 3;
const TEXT = 24;

const STATUS_SHADE: Record<StepStatus, Shade> = {
  pending: "planned",
  running: "active",
  done: "done",
  failed: "failed",
  skipped: "skipped",
};

function pageShade(issue: Issue, { page, stage }: NavSpot): Shade {
  if (page === "issue") {
    return issue.status === "new" ? "planned" : "done";
  }
  const found = stageNamed(issue, stage);
  if (found && isMergeStage(found)) {
    if (issue.status === "merged") {
      return "done";
    }
    if (issue.status === "done") {
      return "skipped";
    }
    if (issue.merge?.running) {
      return "active";
    }
    return issue.merge ? "failed" : "planned";
  }
  return STATUS_SHADE[statusOf(stepOf(issue, stage))];
}

const MARKER =
  "pointer-events-none absolute top-1/2 z-20 -translate-x-1/2 -translate-y-1/2";

function Dot({ shade }: { shade: Shade }) {
  return (
    <span
      aria-hidden
      className={cn(MARKER, "size-1.5 rounded-full", DOT[shade])}
      style={{ left: DOT_X }}
    />
  );
}

function Row({
  label,
  marker,
  current,
  dim,
  disabledReason,
  onPick,
  children,
}: {
  label: string;
  marker: ReactNode;
  current: boolean;
  dim: boolean;
  disabledReason?: string;
  onPick: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="relative flex h-8 items-center">
      {marker}
      <button
        type="button"
        className={cn(
          "flex h-7 min-w-0 flex-1 items-center gap-2 rounded-lg pr-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring enabled:hover:bg-muted/60 disabled:cursor-default",
          current && "bg-muted enabled:hover:bg-muted",
          dim && "text-muted-foreground/50",
        )}
        style={{ paddingLeft: TEXT }}
        aria-current={current ? "step" : undefined}
        aria-label={label}
        disabled={Boolean(disabledReason)}
        title={disabledReason}
        onClick={onPick}
      >
        <span className="flex-1 truncate">{label}</span>
        {children}
      </button>
    </div>
  );
}

const pageDisabledReason = (issue: Issue, page: Page): string | undefined =>
  page === "issue" || issue.status !== "new"
    ? undefined
    : "Start the issue first.";

function stageAgent(issue: Issue, stage: string): string | undefined {
  const found = stageNamed(issue, stage);
  if (!found) {
    return undefined;
  }
  if (isApproval(found)) {
    return "You";
  }
  if (!isAgentStage(found)) {
    return undefined;
  }
  const session = stageSession(issue, stage);
  if (session && staleBy(issue, session)) {
    return "Stale";
  }
  const model = found.claude?.model ?? issue.claude?.model;
  return model && MODELS[model];
}

function PageRow({
  issue,
  spot,
  picked,
  dim,
  onPick,
}: {
  issue: Issue;
  spot: NavSpot;
  picked: Picked;
  dim: boolean;
  onPick: (next: Pick) => void;
}) {
  const { page, stage } = spot;
  const staged = stage !== undefined;
  return (
    <Row
      label={staged ? labelOf(stage) : LABELS[page]}
      marker={<Dot shade={pageShade(issue, spot)} />}
      current={picked.page === page && picked.stage === stage}
      dim={dim}
      disabledReason={pageDisabledReason(issue, page)}
      onPick={() => onPick({ page, stage })}
    >
      {staged && reviewApproval(issue, stage) && issue.worktree && (
        <DiffStat issueNum={issue.issueNum} />
      )}
      {staged && (
        <span className="text-xs text-muted-foreground">
          {stageAgent(issue, stage)}
        </span>
      )}
    </Row>
  );
}

function reviewApproval(issue: Issue, stage: string): boolean {
  const found = stageNamed(issue, stage);
  return (
    found !== undefined && isApproval(found) && found.approval === "review"
  );
}

function spotOf(issue: Issue, session: IssueStep): Spot | undefined {
  const latest = issue.turns.findLast(
    (turn) => turn.session === session.stepId,
  );
  const served = issue.steps.find(
    ({ stepId }) => stepId === latest?.forStep,
  )?.step;
  const stage = stageNamed(issue, served) ?? stageNamed(issue, session.step);
  return stage && { page: "stage", stage: stage.name };
}

function Nav({
  issue,
  picked,
  onPick,
}: {
  issue: Issue;
  picked: Picked;
  onPick: (next: Pick) => void;
}) {
  const at = { issue, picked, onPick };
  const spots = spotsOf(issue);
  const spot =
    picked.page === "stage" && picked.stage !== undefined
      ? { page: picked.page, stage: picked.stage }
      : picked.session
        ? spotOf(issue, picked.session)
        : undefined;
  const reached = spots.findIndex((candidate) => sameSpot(spot, candidate));
  return (
    <div className="no-scrollbar flex w-56 shrink-0 flex-col gap-3 overflow-y-auto border-r p-3 font-system text-[13px]">
      <nav className="relative flex flex-col" aria-label="Steps">
        <span
          aria-hidden
          className="pointer-events-none absolute top-4 bottom-4 z-10 w-px bg-border"
          style={{ left: DOT_X }}
        />
        <PageRow {...at} spot={{ page: "issue" }} dim={false} />
        {spots.map((spot, index) => (
          <PageRow key={spot.stage} {...at} spot={spot} dim={index > reached} />
        ))}
      </nav>
      <nav className="flex flex-col" aria-label="Agents">
        <div
          className="group flex h-8 items-center gap-2 pr-1 text-xs font-medium text-muted-foreground"
          style={{ paddingLeft: DOT_EDGE }}
        >
          <span className="flex-1">Agents</span>
          <NewSession issue={issue} />
        </div>
        {sessionsOf(issue).map((session) => {
          const running = openClaude(session) !== undefined;
          return (
            <Row
              key={session.stepId}
              label={sessionName(issue, session)}
              marker={
                <span className={MARKER} style={{ left: DOT_X }}>
                  <AgentStatus
                    running={running}
                    alt={agentStatus(running)}
                    className="size-3"
                  />
                </span>
              }
              current={picked.session?.stepId === session.stepId}
              dim={false}
              onPick={() => onPick({ stepId: session.stepId })}
            />
          );
        })}
      </nav>
    </div>
  );
}

function DependencyOf({ issueNum }: { issueNum: number }) {
  const issues = useStore((state) => state.issues);
  const { AddIssueDependency, RemoveIssueDependency } = useCommands();
  const candidates = Object.values(issues).filter(
    (candidate) => !lineage(issues, candidate.issueNum).includes(issueNum),
  );
  const labels = Object.fromEntries(
    candidates.map(({ issueNum, title }) => [
      issueNum,
      `#${issueNum} ${title || "New issue"}`,
    ]),
  );
  const parent = issues[issueNum]?.parent;
  return (
    <Choice
      name="Dependency of"
      labels={labels}
      empty="None"
      value={
        parent !== undefined && parent in labels ? String(parent) : undefined
      }
      onChange={(next) => {
        if (next !== undefined) {
          AddIssueDependency({ issueNum: Number(next), dependsOn: issueNum });
        } else if (parent !== undefined) {
          RemoveIssueDependency({ issueNum: parent, dependsOn: issueNum });
        }
      }}
    />
  );
}

function MarkDone({ issueNum }: { issueNum: number }) {
  const { MarkIssueDone } = useCommands();
  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={MarkIssueDone.isInFlight}
      onClick={() => MarkIssueDone({ issueNum })}
    >
      {MarkIssueDone.isInFlight ? (
        <LoaderIcon className="animate-spin" />
      ) : (
        <CheckIcon />
      )}
      Mark done
    </Button>
  );
}

function Duplicate({ issue }: { issue: Issue }) {
  const { StartOver } = useCommands();
  const workflows =
    useStore((state) => state.repository?.workflows) ?? NO_WORKFLOWS;
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState(issue.workflow?.id);
  const [close, setClose] = useState(true);
  const [replace, setReplace] = useState(true);
  const workflow = workflows.find(({ id }) => id === picked) ?? workflows[0];
  const names = Object.fromEntries(workflows.map(({ id, name }) => [id, name]));
  const { issueNum } = issue;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    StartOver({ issueNum, workflow: workflow?.id, close, replace });
    setOpen(false);
  };
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger
        render={
          <Button variant="ghost" size="sm" disabled={StartOver.isInFlight} />
        }
      >
        {StartOver.isInFlight ? (
          <LoaderIcon className="animate-spin" />
        ) : (
          <CopyIcon />
        )}
        Duplicate
      </DialogTrigger>
      <DialogContent>
        <form className="grid gap-4" onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>Duplicate issue</DialogTitle>
            <DialogDescription>
              Starts a new issue with the same title and text.
            </DialogDescription>
          </DialogHeader>
          <Choice
            name="Workflow"
            labels={names}
            optional={false}
            value={workflow?.id}
            onChange={setPicked}
          />
          {!closedReason(issue) && (
            <RadioGroup
              aria-label="This issue"
              value={close ? "close" : "keep"}
              onValueChange={(value) => setClose(value === "close")}
            >
              <label className="flex items-center gap-2">
                <RadioGroupItem value="close" />
                Close this issue
              </label>
              <label className="flex items-center gap-2">
                <RadioGroupItem value="keep" />
                Keep this issue open
              </label>
            </RadioGroup>
          )}
          <label className="flex items-start gap-2">
            <Switch
              className="mt-0.5"
              checked={replace}
              onCheckedChange={setReplace}
            />
            <span className="grid gap-1">
              Update issue dependencies
              <span className="text-muted-foreground">
                The new issue takes over this issue's sub-issues and the issue
                it is a dependency of.
              </span>
            </span>
          </label>
          <DialogFooter>
            <DialogClose
              render={<Button type="button" variant="outline" size="sm" />}
            >
              Cancel
            </DialogClose>
            <Button type="submit" size="sm" disabled={!workflow}>
              Duplicate
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function IssueView({ issueNum }: { issueNum: number }) {
  const card = useStore((state) => state.issues[issueNum]);
  const issue = useStore(
    (state) => state.loaded[issueNum]?.state?.issues[issueNum],
  );
  const unloaded = useStore((state) => !state.loaded[issueNum]);
  const page = useStore((state) => state.page);
  const stage = useStore((state) => state.stage);
  const stepId = useStore((state) => state.stepId);
  const gone = useStore(
    (state) => state.last >= issueNum && !state.issues[issueNum],
  );
  const { LoadIssue, LoadRepository, SelectIssue, CloseIssueView } =
    useCommands();
  const worktree = card?.worktree;
  const label = card ? statusLabel(card) : undefined;
  const seen = useRef({ issueNum, label });
  useEffect(() => {
    if (unloaded) {
      LoadIssue({ issueNum });
    }
  }, [LoadIssue, issueNum, unloaded]);
  useEffect(() => {
    LoadRepository();
  }, [LoadRepository, issueNum, worktree]);
  const pinned =
    page !== undefined || stage !== undefined || stepId !== undefined;
  useEffect(() => {
    const before = seen.current;
    seen.current = { issueNum, label };
    const advanced =
      before.issueNum === issueNum && before.label && label !== before.label;
    if (pinned && label && advanced) {
      SelectIssue({ issueNum });
    }
  }, [SelectIssue, issueNum, label, pinned]);
  useEffect(() => {
    if (gone) {
      CloseIssueView();
    }
  }, [CloseIssueView, gone]);
  if (!issue) {
    return null;
  }
  const session = sessionsOf(issue).find(
    (candidate) => candidate.stepId === stepId,
  );
  const staged =
    page !== "stage" ||
    (stage !== undefined && stageNamed(issue, stage) !== undefined);
  const picked =
    page && staged
      ? { page, stage }
      : session
        ? { session }
        : defaultPick(issue);
  return (
    <article
      className="flex h-full flex-col"
      aria-label={issue.title || "New issue"}
    >
      <header className="flex h-12 shrink-0 items-center gap-2 border-b pr-2 pl-5">
        <h1 className="m-0 min-w-0 truncate text-base font-medium">
          {issue.title || "New issue"}
        </h1>
        <span className="shrink-0 text-sm text-muted-foreground">{label}</span>
        <span className="ml-auto" />
        <DependencyOf issueNum={issueNum} />
        {issue.status !== "new" && <Duplicate key={issueNum} issue={issue} />}
        {issue.status === "open" && <MarkDone issueNum={issueNum} />}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Close"
          onClick={CloseIssueView}
        >
          <XIcon />
        </Button>
      </header>
      <div className="flex min-h-0 flex-1">
        <Nav
          key={issue.issueNum}
          issue={issue}
          picked={picked}
          onPick={(next) => SelectIssue({ issueNum, ...next })}
        />
        <div className="flex min-w-0 flex-1 flex-col gap-4 px-6 py-5">
          {picked.page === "issue" && <IssuePage issue={issue} />}
          {picked.page === "stage" && picked.stage !== undefined && (
            <StagePage key={picked.stage} issue={issue} stage={picked.stage} />
          )}
          {picked.page === undefined && picked.session && (
            <SessionPanel
              key={picked.session.stepId}
              issue={issue}
              session={picked.session}
            />
          )}
        </div>
      </div>
    </article>
  );
}
