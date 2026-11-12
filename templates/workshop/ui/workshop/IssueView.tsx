import { cn } from "cn";
import {
  CheckIcon,
  ChevronDownIcon,
  InfoIcon,
  LoaderIcon,
  PlayIcon,
  PlusIcon,
  RotateCwIcon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type FormEvent,
  type ReactNode,
} from "react";
import { SessionTerminal } from "stelisjs/react";
import {
  agentOf,
  commandOf,
  commitStage,
  committed,
  mergeStage,
  currentPhase,
  nextPhase,
  openClaude,
  pendingStage,
  progress,
  sessionFor,
  sessionName,
  sessionsOf,
  stageOptions,
  stageStep,
  stageTurns,
  stagesOf,
  stepOf,
  turnsOf,
  type Issue,
  type IssueStep,
  type Phase,
  type Preview,
  type StepStatus,
  type Turn,
} from "../../events/projection.ts";
import {
  isAgentStage,
  type CheckedStep,
  type ClaudeOptions,
  type Effort,
  type Model,
  type Page,
  type PermissionMode,
  type ProjectCommand,
  type StageKind,
  type Workflow,
  type WorkflowStage,
} from "../../events/schema.ts";
import { Button } from "./components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "./components/ui/item.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./components/ui/select.tsx";
import { Textarea } from "./components/ui/textarea.tsx";
import { DOT, type Shade } from "./Graph.tsx";
import { isWritten, issueMarkdown, parseIssueMarkdown } from "./issueMarkdown.ts";
import { MarkdownEditor } from "./MarkdownEditor.tsx";
import { useCommands, useStore } from "./store.ts";
import { STAGE_LABELS, statusLabel, vscodeUrl } from "./view.ts";

type Section = Exclude<Page, "issue">;

const SECTIONS: readonly Section[] = [
  "setup",
  "stage",
  "format",
  "lint",
  "test",
  "preview",
  "review",
  "commit",
  "merge",
];

const LABELS: Record<Page, string> = {
  issue: "Issue",
  setup: "Setup",
  stage: "Stage",
  format: "Format",
  lint: "Lint",
  test: "Tests",
  preview: "Preview",
  review: "Review",
  commit: "Commit",
  merge: "Merge",
};

const STEP_PAGES: readonly Page[] = ["setup", "format", "lint", "test"];

const isStepPage = (page: Page): page is ProjectCommand => STEP_PAGES.includes(page);

interface Spot {
  page: Section;
  stage?: number;
}

type NavSpot = Spot | { page: "issue"; stage?: undefined };

const sameSpot = (a: Spot | undefined, b: Spot) => a?.page === b.page && a.stage === b.stage;

const previewable = (issue: Issue) => !issue.workflow || commandOf(issue, "preview") !== undefined;

const mergeable = (issue: Issue) =>
  issue.status === "merged" || !issue.workflow || mergeStage(issue) !== undefined;

const spotsOf = (issue: Issue): Spot[] =>
  SECTIONS.filter((section) => section !== "preview" || previewable(issue))
    .filter((section) => section !== "merge" || mergeable(issue))
    .flatMap((page): Spot[] =>
      page === "stage" ? stagesOf(issue).map((_, stage) => ({ page, stage })) : [{ page }],
    );

type Picked =
  | { page: Page; stage?: number; session?: undefined }
  | { page?: undefined; stage?: undefined; session: IssueStep };

function awaitedApproval(issue: Issue): number | undefined {
  const stage = pendingStage(issue);
  if (stage === undefined || stagesOf(issue)[stage]?.kind !== "approval") return undefined;
  return progress(issue) === "waiting" && nextPhase(issue) === "agent" ? stage : undefined;
}

function defaultPick(issue: Issue): Picked {
  if (issue.status === "new") return { page: "issue" };
  if (issue.status === "merged" || issue.merge?.running) return { page: "merge" };
  const status = progress(issue);
  if (status === "done") return { page: mergeable(issue) ? "merge" : "commit" };
  if (status === "waiting" && nextPhase(issue) === "commit") return { page: "review" };
  const approval = awaitedApproval(issue);
  if (approval !== undefined) return { page: "stage", stage: approval };
  const { phase } = currentPhase(issue);
  const step = phase === "agent" ? agentOf(issue) : stepOf(issue, phase);
  const serving = step?.status === "running" ? sessionFor(issue, step) : undefined;
  if (serving) return { session: serving };
  if (phase !== "agent") return { page: phase };
  return step ? { session: step } : { page: "setup" };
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

const setByEveryAgent = (stages: readonly WorkflowStage[], option: "model" | "effort") =>
  stages.length > 0 && stages.every((stage) => !isAgentStage(stage) || stage[option] !== undefined);

function Choice<T extends string>({
  name,
  labels,
  value,
  optional = true,
  onChange,
}: {
  name: string;
  labels: Record<T, string>;
  value: T | undefined;
  optional?: boolean;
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
        {optional && <SelectItem value={null}>Default</SelectItem>}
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
  const workflows = useStore((state) => state.repository?.workflows) ?? NO_WORKFLOWS;
  const [markdown, setMarkdown] = useState(() => issueMarkdown(issue));
  const [claude, setClaude] = useState<ClaudeOptions>(last);
  const [picked, setPicked] = useState(lastWorkflow);
  const workflow = workflows.find(({ name }) => name === picked) ?? workflows[0];
  const stages = workflow?.stages ?? [];
  const names = Object.fromEntries(workflows.map(({ name }) => [name, name]));
  const [source, setSource] = useState(false);
  const sourceRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const field = sourceRef.current;
    if (!source || !field) return;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }, [source]);
  const choose = (change: Partial<ClaudeOptions>) => setClaude({ ...claude, ...change });
  const unsaved = useRef<{ markdown: string; timer: ReturnType<typeof setTimeout> }>(undefined);
  const { issueNum } = issue;
  const save = (written: string) => WriteIssue({ issueNum, ...parseIssueMarkdown(written) });
  const cancel = () => {
    if (unsaved.current) clearTimeout(unsaved.current.timer);
    unsaved.current = undefined;
  };
  const change = (next: string) => {
    setMarkdown(next);
    const before = parseIssueMarkdown(markdown);
    const after = parseIssueMarkdown(next);
    if (before.title === after.title && before.prompt === after.prompt) return;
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
      if (unsaved.current) save(unsaved.current.markdown);
      cancel();
    },
    [issueNum],
  );
  const written = parseIssueMarkdown(markdown);
  const ready = isWritten(written);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    cancel();
    SetupWorktree({ issueNum, ...written, claude, workflow: workflow?.name });
  };
  return (
    <form aria-label="Issue" className="flex min-h-0 flex-1 flex-col gap-3" onSubmit={submit}>
      <div className="issue-editor flex min-h-0 flex-1 flex-col overflow-y-auto rounded-lg border bg-card">
        {source ? (
          <textarea
            ref={sourceRef}
            aria-label="Markdown"
            className="block h-full min-h-full w-full resize-none bg-transparent p-3 font-mono text-sm outline-none"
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
        {workflow && (
          <Choice
            name="Workflow"
            labels={names}
            value={workflow.name}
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
        <Button type="submit" size="sm" disabled={!ready || SetupWorktree.isInFlight}>
          {SetupWorktree.isInFlight && <LoaderIcon className="animate-spin" />}
          Start
        </Button>
      </div>
    </form>
  );
}

function Shell({
  label,
  controls,
  runId,
  footer,
  children,
}: {
  label: string;
  controls?: ReactNode;
  runId?: string;
  footer?: ReactNode;
  children?: ReactNode;
}) {
  const command = useStore((state) => (runId ? state.runs[runId]?.command : undefined));
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-3" aria-label={label}>
      <div className="flex min-h-8 items-center gap-2 pr-6 empty:hidden">
        {controls}
        {command && (
          <code
            className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground"
            title={command}
          >
            {command}
          </code>
        )}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">{children}</div>
      <div className="flex justify-end gap-2 empty:hidden">{footer}</div>
    </section>
  );
}

function IssuePage({ issue }: { issue: Issue }) {
  return (
    <Shell label={LABELS.issue}>
      {issue.status === "new" ? (
        <Prompt key={issue.issueNum} issue={issue} />
      ) : (
        <pre className="m-0 rounded-lg border bg-card px-3 py-2.5 font-sans text-sm whitespace-pre-wrap">
          {issueMarkdown(issue).trimEnd()}
        </pre>
      )}
    </Shell>
  );
}

function Terminal({
  runId,
  start,
  starting = false,
  blocked,
  label = "Start",
}: {
  runId: string | undefined;
  start?: () => void;
  starting?: boolean;
  blocked?: string;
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
              title={blocked ?? label}
              disabled={starting || Boolean(blocked)}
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
  blocked,
  prominent = true,
}: {
  runId: string | undefined;
  start?: () => void;
  restart?: () => void;
  starting: boolean;
  restarting?: boolean;
  blocked?: string;
  prominent?: boolean;
}) {
  const { StopRuns } = useCommands();
  if (runId)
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
          <Action variant="outline" icon={<RotateCwIcon />} busy={restarting} onClick={restart}>
            Restart
          </Action>
        )}
      </>
    );
  if (!start) return null;
  return (
    <Action
      variant={prominent ? "default" : "outline"}
      icon={<PlayIcon />}
      busy={starting || restarting}
      disabled={Boolean(blocked)}
      title={blocked}
      onClick={start}
    >
      Start
    </Action>
  );
}

function blockedBy(issue: Issue): string | undefined {
  return issue.status === "merged" ? "The issue is merged." : undefined;
}

function Next({ issue, phase, session }: { issue: Issue; phase: Phase; session?: IssueStep }) {
  const { RunProjectCommand, RunStage, SelectIssue } = useCommands();
  const current = currentPhase(issue);
  if (current.phase !== phase || (session && issue.agent !== session.stepId)) return null;
  if (current.status === "running" || current.status === "pending") return null;
  const next = nextPhase(issue);
  if (!next && current.status === "failed") return null;
  const { issueNum } = issue;
  const variant = current.status === "failed" ? "outline" : "default";
  if (next === "commit" || !next) {
    if (progress(issue) === "running" || (!next && !mergeable(issue))) return null;
    const page = next ? "review" : "merge";
    return (
      <Button variant={variant} onClick={() => SelectIssue({ issueNum, page })}>
        Next: {LABELS[page]}
      </Button>
    );
  }
  const blocked = blockedBy(issue);
  if (next !== "agent")
    return (
      <Action
        variant={variant}
        busy={RunProjectCommand.isInFlight}
        disabled={Boolean(blocked)}
        title={blocked}
        onClick={() => RunProjectCommand({ issueNum, command: next })}
      >
        Next: {LABELS[next]}
      </Action>
    );
  const stage = pendingStage(issue) ?? 0;
  const kind = stagesOf(issue)[stage]?.kind ?? "implement";
  if (kind === "approval")
    return (
      <Button variant={variant} onClick={() => SelectIssue({ issueNum, page: "stage", stage })}>
        Next: {STAGE_LABELS[kind]}
      </Button>
    );
  return (
    <Action
      variant={variant}
      busy={RunStage.isInFlight}
      disabled={Boolean(blocked)}
      title={blocked}
      onClick={() => RunStage({ issueNum, stage })}
    >
      Next: {STAGE_LABELS[kind]}
    </Action>
  );
}

function SessionMenu({
  issue,
  label,
  busy,
  blocked,
  prominent = true,
  onPick,
}: {
  issue: Issue;
  label: string;
  busy: boolean;
  blocked?: string;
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
            disabled={busy || Boolean(blocked)}
            title={blocked}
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
        <DropdownMenuItem onClick={() => onPick(undefined)}>New session</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SendToClaude({ issue, name }: { issue: Issue; name: CheckedStep }) {
  const { ResumeSession, StartSession } = useCommands();
  const failed = stepOf(issue, name);
  if (failed?.status !== "failed" || failed.exit?.stopped || failed.output === undefined)
    return null;
  const { issueNum } = issue;
  const failure = { step: name, output: failed.output };
  const send = (session: IssueStep | undefined) => {
    if (!session?.sessionId) return StartSession({ issueNum, failure });
    const { stepId, sessionId, claude } = session;
    ResumeSession({ issueNum, stepId, sessionId, claude, failure });
  };
  return (
    <SessionMenu
      issue={issue}
      label="Fix in session"
      busy={ResumeSession.isInFlight || StartSession.isInFlight}
      blocked={blockedBy(issue)}
      onPick={send}
    />
  );
}

function optionsLabel({ model, effort, permissionMode }: ClaudeOptions = {}): string {
  return [
    model && MODELS[model],
    effort && EFFORTS[effort],
    `Permissions: ${permissionMode ? PERMISSION_MODES[permissionMode] : "Default"}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

function Excerpt({ label, children }: { label: string; children: string }) {
  return (
    <section className="flex flex-col gap-1.5" aria-label={label}>
      <h3 className="m-0 text-xs font-medium text-muted-foreground">{label}</h3>
      <pre className="m-0 rounded-md bg-muted px-3 py-2 font-mono text-xs break-words whitespace-pre-wrap">
        {children}
      </pre>
    </section>
  );
}

function TurnCommand({ name, options, turn }: { name: string; options: string; turn: Turn }) {
  const command = useStore((state) => state.runs[turn.runId]?.command);
  if (!command) return null;
  return (
    <Dialog>
      <DialogTrigger
        render={<Button variant="ghost" size="xs" className="font-normal text-muted-foreground" />}
      >
        <InfoIcon />
        CLI command
      </DialogTrigger>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{name}</DialogTitle>
          <DialogDescription>{options}</DialogDescription>
        </DialogHeader>
        <div className="flex max-h-[70vh] min-w-0 flex-col gap-3 overflow-y-auto">
          <Excerpt label="Command">{command}</Excerpt>
          {turn.prompt && <Excerpt label="Prompt">{turn.prompt}</Excerpt>}
        </div>
      </DialogContent>
    </Dialog>
  );
}

const AGENTS_USED = "Agents used";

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
      className={cn(running && "animate-blink motion-reduce:animate-none", className)}
    />
  );
}

function AgentTurns({ issue, turns }: { issue: Issue; turns: Turn[] }) {
  const { SelectIssue } = useCommands();
  return (
    <ItemGroup className="gap-0 p-1" aria-label={AGENTS_USED}>
      {turns.map((turn) => {
        const session = issue.steps.find((step) => step.stepId === turn.session);
        if (!session) return null;
        const name = sessionName(issue, session);
        const options = optionsLabel(session.claude);
        const running = openClaude(turn) !== undefined;
        const open = () => SelectIssue({ issueNum: issue.issueNum, stepId: session.stepId });
        return (
          <Item key={turn.runId} role="listitem" className="relative hover:bg-muted">
            <ItemMedia variant="icon">
              <AgentStatus running={running} className="size-4" />
            </ItemMedia>
            <ItemContent className="min-w-0">
              <ItemTitle>
                <button
                  type="button"
                  className="cursor-pointer font-medium outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring"
                  title="Open the agent session"
                  onClick={open}
                >
                  {name}
                </button>
              </ItemTitle>
              <ItemDescription>
                {agentStatus(running)} · {options}
              </ItemDescription>
            </ItemContent>
            <ItemActions className="relative z-10">
              <TurnCommand name={name} options={options} turn={turn} />
            </ItemActions>
          </Item>
        );
      })}
    </ItemGroup>
  );
}

function AgentsUsed({ issue, turns }: { issue: Issue; turns: Turn[] }) {
  if (turns.length === 0) return null;
  return (
    <section className="flex shrink-0 flex-col gap-1.5">
      <h3 className="m-0 text-xs font-medium text-muted-foreground">{AGENTS_USED}</h3>
      <div className="rounded-lg border">
        <AgentTurns issue={issue} turns={turns} />
      </div>
    </section>
  );
}

function Message({ label, children }: { label: string; children: string }) {
  return (
    <section className="flex shrink-0 flex-col gap-1.5" aria-label={label}>
      <h3 className="m-0 text-xs font-medium text-muted-foreground">{label}</h3>
      <pre className="m-0 rounded-lg border bg-card px-3 py-2.5 font-sans text-sm whitespace-pre-wrap">
        {children}
      </pre>
    </section>
  );
}

function AgentStagePage({ issue, stage, kind }: { issue: Issue; stage: number; kind: StageKind }) {
  const { RunStage } = useCommands();
  const step = stageStep(issue, stage);
  const { issueNum } = issue;
  const blocked = blockedBy(issue);
  return (
    <Shell
      label={STAGE_LABELS[kind]}
      controls={
        step?.status !== "running" && (
          <Action
            variant={step ? "outline" : "default"}
            icon={<PlayIcon />}
            busy={RunStage.isInFlight}
            disabled={Boolean(blocked)}
            title={blocked}
            onClick={() => RunStage({ issueNum, stage })}
          >
            {step ? "Run again" : "Start"}
          </Action>
        )
      }
      footer={step && <Next issue={issue} phase="agent" session={step} />}
    >
      {step ? (
        <AgentsUsed issue={issue} turns={stageTurns(issue, stage)} />
      ) : (
        <p className="m-0 text-muted-foreground">No agent has worked on this stage yet.</p>
      )}
      <Failure step={step} />
      {step?.message && <Message label="Last message">{step.message}</Message>}
    </Shell>
  );
}

function ApprovalPage({ issue, stage }: { issue: Issue; stage: number }) {
  const { ApproveStage, ResumeSession } = useCommands();
  const [feedback, setFeedback] = useState("");
  const reviewed = stageStep(issue, stage - 1);
  const before = stagesOf(issue)[stage - 1];
  const label = before ? STAGE_LABELS[before.kind] : "previous";
  const working = reviewed?.status === "running" || openClaude(reviewed) !== undefined;
  const pending = pendingStage(issue);
  const approved = pending === undefined || pending > stage;
  const blocked =
    blockedBy(issue) ??
    (working || reviewed?.status !== "done"
      ? `The ${label.toLowerCase()} stage has not finished.`
      : undefined);
  const { issueNum } = issue;
  const send = (event: FormEvent) => {
    event.preventDefault();
    const prompt = feedback.trim();
    if (!reviewed?.sessionId || !prompt) return;
    const { stepId, sessionId, claude } = reviewed;
    ResumeSession({ issueNum, stepId, sessionId, claude, prompt });
    setFeedback("");
  };
  return (
    <Shell
      label={STAGE_LABELS.approval}
      controls={
        approved ? (
          <p className="m-0 text-muted-foreground">Approved</p>
        ) : (
          <Action
            icon={<CheckIcon />}
            busy={ApproveStage.isInFlight}
            disabled={Boolean(blocked)}
            title={blocked}
            onClick={() => ApproveStage({ issueNum, stage })}
          >
            Approve
          </Action>
        )
      }
    >
      {reviewed?.message ? (
        <Message label={label}>{reviewed.message}</Message>
      ) : (
        <p className="m-0 text-muted-foreground">
          {working
            ? `Claude is still working on the ${label.toLowerCase()}.`
            : `The ${label.toLowerCase()} stage has not finished.`}
        </p>
      )}
      {!approved && reviewed?.sessionId && (
        <form aria-label="Feedback" className="flex shrink-0 flex-col gap-2" onSubmit={send}>
          <Textarea
            aria-label="Feedback"
            placeholder={`What should change in the ${label.toLowerCase()}?`}
            value={feedback}
            onChange={(event) => setFeedback(event.target.value)}
          />
          <div className="flex justify-end">
            <Action
              type="submit"
              variant="outline"
              busy={ResumeSession.isInFlight}
              disabled={working || !feedback.trim() || Boolean(blockedBy(issue))}
            >
              Send feedback
            </Action>
          </div>
        </form>
      )}
    </Shell>
  );
}

function StagePage({ issue, stage }: { issue: Issue; stage: number }) {
  const found = stagesOf(issue)[stage];
  if (!found) return null;
  return found.kind === "approval" ? (
    <ApprovalPage issue={issue} stage={stage} />
  ) : (
    <AgentStagePage issue={issue} stage={stage} kind={found.kind} />
  );
}

function SessionPanel({ issue, session }: { issue: Issue; session: IssueStep }) {
  const { ResumeSession, RestartSession } = useCommands();
  const ref = { issueNum: issue.issueNum, stepId: session.stepId };
  const { sessionId, claude } = session;
  const open = openClaude(session);
  const busy = blockedBy(issue) !== undefined && session.status !== "running";
  const resumable = sessionId !== undefined && !open && !busy;
  const resume = () => {
    if (sessionId) ResumeSession({ ...ref, sessionId, claude });
  };
  const restart = () => {
    if (sessionId && open) RestartSession({ ...ref, sessionId, claude, runIds: [open] });
  };
  const done = session.status === "done";
  return (
    <Shell
      label={sessionName(issue, session)}
      controls={
        <Controls
          runId={sessionId && open}
          start={resumable ? resume : undefined}
          restart={restart}
          starting={ResumeSession.isInFlight}
          restarting={RestartSession.isInFlight}
          prominent={!done}
        />
      }
      runId={session.runId}
      footer={done && <Next issue={issue} phase="agent" session={session} />}
    >
      {!session.runId && <Failure step={session} />}
      <Terminal runId={session.runId} />
    </Shell>
  );
}

const statusOf = (step: IssueStep | undefined): StepStatus => step?.status ?? "pending";

function Failure({ step }: { step: IssueStep | undefined }) {
  if (!step?.output || (step.status !== "failed" && step.status !== "pending")) return null;
  return <Output output={step.output} />;
}

function StepPanel({ issue, name }: { issue: Issue; name: ProjectCommand }) {
  const { RunProjectCommand, RestartStep } = useCommands();
  const step = stepOf(issue, name);
  const { issueNum } = issue;
  const open = openClaude(step);
  const start = () => RunProjectCommand({ issueNum, command: name });
  const starting = RunProjectCommand.isInFlight || step?.status === "running";
  const blocked = blockedBy(issue);
  return (
    <Shell
      label={LABELS[name]}
      controls={
        <Controls
          runId={open}
          start={start}
          restart={() => open && RestartStep({ issueNum, step: name, runIds: [open] })}
          starting={starting}
          restarting={RestartStep.isInFlight}
          blocked={blocked}
          prominent={statusOf(step) === "pending"}
        />
      }
      runId={step?.runId}
      footer={
        <>
          {name !== "setup" && <SendToClaude issue={issue} name={name} />}
          <Next issue={issue} phase={name} />
        </>
      }
    >
      {!step?.runId && <Failure step={step} />}
      <Terminal runId={step?.runId} start={start} starting={starting} blocked={blocked} />
    </Shell>
  );
}

function CommitPage({ issue }: { issue: Issue }) {
  const { CommitIssue } = useCommands();
  const step = stepOf(issue, "commit");
  const { issueNum } = issue;
  const running = step?.status === "running";
  return (
    <Shell
      label={LABELS.commit}
      controls={
        !running && (
          <SessionMenu
            issue={issue}
            label="Commit"
            busy={CommitIssue.isInFlight}
            blocked={blockedBy(issue)}
            prominent={statusOf(step) === "pending"}
            onPick={(session) => CommitIssue({ issueNum, session: session?.stepId })}
          />
        )
      }
      footer={
        <>
          <SendToClaude issue={issue} name="commit" />
          <Next issue={issue} phase="commit" />
        </>
      }
    >
      {step?.status === "skipped" && (
        <p className="m-0 text-muted-foreground">
          {commitStage(issue)
            ? "There was nothing to commit."
            : "The issue's workflow has no commit stage."}
        </p>
      )}
      {step?.sha && (
        <p className="m-0 text-muted-foreground">
          Committed <code className="font-mono text-xs">{step.sha.slice(0, 7)}</code>
        </p>
      )}
      <Failure step={step} />
      <AgentsUsed issue={issue} turns={turnsOf(issue, "commit")} />
    </Shell>
  );
}

function useMissingWorktree(issue: Issue): ReactNode {
  const worktrees = useStore((state) => state.repository?.worktrees);
  const { worktree } = issue;
  if (!worktree) return <p className="m-0 text-muted-foreground">Start the issue first.</p>;
  if (worktrees && !worktrees.includes(worktree))
    return (
      <p className="m-0 text-muted-foreground">
        The worktree <code className="font-mono text-xs">{worktree}</code> is gone.
      </p>
    );
  return undefined;
}

function DiffStat({ issueNum }: { issueNum: number }) {
  const diff = useStore((state) => state.diffs[issueNum]);
  if (!diff) return null;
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

function PreviewPage({ issue }: { issue: Issue }) {
  const { PreviewIssue, SelectIssue } = useCommands();
  const missing = useMissingWorktree(issue);
  const { issueNum, preview } = issue;
  if (missing) return <Shell label={LABELS.preview}>{missing}</Shell>;
  if (!previewable(issue))
    return (
      <Shell label={LABELS.preview}>
        <p className="m-0 text-muted-foreground">The issue's workflow has no preview stage.</p>
      </Shell>
    );
  const start = () => PreviewIssue({ issueNum });
  const starting = PreviewIssue.isSending || Boolean(preview?.running);
  return (
    <Shell
      label={LABELS.preview}
      controls={
        <Controls
          runId={preview?.running ? preview.runId : undefined}
          start={start}
          restart={start}
          starting={starting}
          prominent={!preview}
        />
      }
      runId={preview?.runId}
      footer={
        <Button onClick={() => SelectIssue({ issueNum, page: "review" })}>
          Next: {LABELS.review}
        </Button>
      }
    >
      <Terminal runId={preview?.runId} start={start} starting={starting} />
    </Shell>
  );
}

function Review({ issue }: { issue: Issue }) {
  const { CommitIssue, LoadDiff } = useCommands();
  const missing = useMissingWorktree(issue);
  const { issueNum, worktree } = issue;
  const blocked = blockedBy(issue);
  useEffect(() => {
    if (worktree) LoadDiff({ issueNum });
  }, [LoadDiff, issueNum, worktree]);
  if (missing || !worktree) return <Shell label={LABELS.review}>{missing}</Shell>;
  return (
    <Shell
      label={LABELS.review}
      controls={
        <Button variant="outline" render={<a href={vscodeUrl(worktree)} />}>
          Open in VS Code
        </Button>
      }
      footer={
        nextPhase(issue) === "commit" && (
          <SessionMenu
            issue={issue}
            label="Next: Commit"
            busy={CommitIssue.isInFlight}
            blocked={blocked}
            onPick={(session) => CommitIssue({ issueNum, session: session?.stepId })}
          />
        )
      }
    >
      <div className="flex items-center gap-2 text-muted-foreground">
        <code className="min-w-0 truncate font-mono text-xs">{worktree}</code>
        <DiffStat issueNum={issueNum} />
        <RefreshDiff issueNum={issueNum} />
      </div>
    </Shell>
  );
}

function MergePage({ issue }: { issue: Issue }) {
  const { MergeIssue } = useCommands();
  const missing = useMissingWorktree(issue);
  const { merge } = issue;
  const merged = issue.status === "merged";
  if (!merged && missing) return <Shell label={LABELS.merge}>{missing}</Shell>;
  const start = () => MergeIssue({ issueNum: issue.issueNum });
  const startable = !merged && !merge?.running;
  return (
    <Shell
      label={LABELS.merge}
      controls={
        startable && (
          <Action busy={MergeIssue.isInFlight} onClick={start}>
            {merge ? "Merge again" : "Merge"}
          </Action>
        )
      }
      runId={merge?.runId}
    >
      <Terminal
        runId={merge?.runId}
        start={startable ? start : undefined}
        starting={MergeIssue.isInFlight}
        label="Merge"
      />
    </Shell>
  );
}

function StageItem({
  issueNum,
  stage,
  kind,
}: {
  issueNum: number;
  stage: number;
  kind: StageKind;
}) {
  const { RunStage } = useCommands();
  return (
    <DropdownMenuItem disabled={RunStage.isInFlight} onClick={() => RunStage({ issueNum, stage })}>
      {STAGE_LABELS[kind]}
    </DropdownMenuItem>
  );
}

function NewSessionItems({ issue }: { issue: Issue }) {
  const { StartSession } = useCommands();
  const { issueNum } = issue;
  return (
    <>
      {stagesOf(issue).map(
        ({ kind }, stage) =>
          kind !== "approval" && (
            <StageItem key={stage} issueNum={issueNum} stage={stage} kind={kind} />
          ),
      )}
      <DropdownMenuItem
        disabled={StartSession.isInFlight}
        onClick={() => StartSession({ issueNum })}
      >
        Empty session
      </DropdownMenuItem>
    </>
  );
}

function NewSession({ issue }: { issue: Issue }) {
  const blocked = issue.status === "new" ? "Start the issue first." : blockedBy(issue);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="New session"
            className="opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 data-[popup-open]:opacity-100"
            disabled={Boolean(blocked)}
            title={blocked}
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

type Pick = { page?: Page; stage?: number; stepId?: string };

const DOT_X = 12;
const DOT_EDGE = DOT_X - 3;
const TEXT = 24;

const STATUS_SHADE: Record<StepStatus, Shade> = {
  pending: "planned",
  running: "active",
  done: "done",
  failed: "failed",
  skipped: "commit",
};

function previewShade(preview: Preview | undefined): Shade {
  if (!preview) return "planned";
  if (preview.running) return "active";
  return preview.finished || preview.stopped ? "done" : "failed";
}

function pageShade(issue: Issue, { page, stage }: NavSpot): Shade {
  switch (page) {
    case "issue":
      return issue.status === "new" ? "planned" : "done";
    case "stage":
      return STATUS_SHADE[statusOf(stage === undefined ? undefined : stageStep(issue, stage))];
    case "preview":
      return previewShade(issue.preview);
    case "review":
      return committed(issue) ? "done" : "planned";
    case "merge":
      if (issue.status === "merged") return "done";
      if (issue.merge?.running) return "active";
      return issue.merge ? "failed" : "planned";
    default:
      return STATUS_SHADE[statusOf(stepOf(issue, page))];
  }
}

const MARKER = "pointer-events-none absolute top-1/2 z-20 -translate-x-1/2 -translate-y-1/2";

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
  blocked,
  onPick,
  children,
}: {
  label: string;
  marker: ReactNode;
  current: boolean;
  dim: boolean;
  blocked?: string;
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
        disabled={Boolean(blocked)}
        title={blocked}
        onClick={onPick}
      >
        <span className="flex-1 truncate">{label}</span>
        {children}
      </button>
    </div>
  );
}

const blockedPage = (issue: Issue, page: Page): string | undefined =>
  page === "issue" || issue.worktree ? undefined : "Start the issue first.";

function stageLabel(issue: Issue, stage: number): string {
  const found = stagesOf(issue)[stage];
  return found ? STAGE_LABELS[found.kind] : LABELS.stage;
}

function stageAgent(issue: Issue, stage: number): string | undefined {
  const found = stagesOf(issue)[stage];
  if (!found) return undefined;
  if (found.kind === "approval") return "You";
  const { model } = stageOptions(issue, found);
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
      label={staged ? stageLabel(issue, stage) : LABELS[page]}
      marker={<Dot shade={pageShade(issue, spot)} />}
      current={picked.page === page && picked.stage === stage}
      dim={dim}
      blocked={blockedPage(issue, page)}
      onPick={() => onPick({ page, stage })}
    >
      {page === "review" && issue.worktree && <DiffStat issueNum={issue.issueNum} />}
      {staged && <span className="text-xs text-muted-foreground">{stageAgent(issue, stage)}</span>}
    </Row>
  );
}

function spotOf(issue: Issue, session: IssueStep): Spot | undefined {
  const latest = issue.turns.findLast((turn) => turn.session === session.stepId);
  if (latest && turnsOf(issue, "commit").includes(latest)) return { page: "commit" };
  return session.stage === undefined ? undefined : { page: "stage", stage: session.stage };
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
  const spot = picked.session
    ? spotOf(issue, picked.session)
    : picked.page && picked.page !== "issue"
      ? { page: picked.page, stage: picked.stage }
      : undefined;
  const reached = spots.findIndex((candidate) => sameSpot(spot, candidate));
  return (
    <div className="no-scrollbar flex w-48 shrink-0 flex-col gap-3 overflow-y-auto font-system text-[13px]">
      <nav className="relative flex flex-col" aria-label="Steps">
        <span
          aria-hidden
          className="pointer-events-none absolute top-4 bottom-4 z-10 w-px bg-border"
          style={{ left: DOT_X }}
        />
        <PageRow {...at} spot={{ page: "issue" }} dim={false} />
        {spots.map((spot, index) => (
          <PageRow
            key={`${spot.page}${spot.stage ?? ""}`}
            {...at}
            spot={spot}
            dim={index > reached}
          />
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
                  <AgentStatus running={running} alt={agentStatus(running)} className="size-3" />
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

export function IssueView({ issueNum }: { issueNum: number }) {
  const issue = useStore((state) => state.issues[issueNum]);
  const page = useStore((state) => state.page);
  const stage = useStore((state) => state.stage);
  const stepId = useStore((state) => state.stepId);
  const { LoadRepository, SelectIssue, CloseIssueView } = useCommands();
  const worktree = issue?.worktree;
  const label = issue ? statusLabel(issue) : undefined;
  const seen = useRef({ issueNum, label });
  useEffect(() => {
    LoadRepository();
  }, [LoadRepository, issueNum, worktree]);
  const pinned = page !== undefined || stage !== undefined || stepId !== undefined;
  useEffect(() => {
    const before = seen.current;
    seen.current = { issueNum, label };
    const advanced = before.issueNum === issueNum && before.label && label !== before.label;
    if (pinned && label && advanced) SelectIssue({ issueNum });
  }, [SelectIssue, issueNum, label, pinned]);
  if (!issue) return null;
  const session = sessionsOf(issue).find((candidate) => candidate.stepId === stepId);
  const staged = page !== "stage" || (stage !== undefined && stage < stagesOf(issue).length);
  const picked: Picked =
    page && staged ? { page, stage } : session ? { session } : defaultPick(issue);
  return (
    <article
      className="relative flex h-full gap-5 px-5 py-4"
      aria-label={issue.title || "New issue"}
    >
      <Button
        variant="ghost"
        size="icon-sm"
        className="absolute top-2 right-2"
        aria-label="Close"
        onClick={CloseIssueView}
      >
        <XIcon />
      </Button>
      <Nav
        key={issue.issueNum}
        issue={issue}
        picked={picked}
        onPick={(next) => SelectIssue({ issueNum, ...next })}
      />
      {picked.page === "issue" && <IssuePage issue={issue} />}
      {picked.page && isStepPage(picked.page) && (
        <StepPanel key={picked.page} issue={issue} name={picked.page} />
      )}
      {picked.page === "stage" && picked.stage !== undefined && (
        <StagePage key={picked.stage} issue={issue} stage={picked.stage} />
      )}
      {picked.page === "commit" && <CommitPage issue={issue} />}
      {picked.page === "preview" && <PreviewPage issue={issue} />}
      {picked.page === "review" && <Review issue={issue} />}
      {picked.page === "merge" && <MergePage issue={issue} />}
      {picked.session && (
        <SessionPanel key={picked.session.stepId} issue={issue} session={picked.session} />
      )}
    </article>
  );
}
