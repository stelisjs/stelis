import { cn } from "cn";
import {
  CheckIcon,
  ChevronDownIcon,
  FileDiffIcon,
  InfoIcon,
  LoaderIcon,
  PlayIcon,
  PlusIcon,
  RotateCwIcon,
  SquareIcon,
  TerminalIcon,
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
  type Issue,
  type IssueStep,
  type StepStatus,
  type Turn,
} from "../../projections/issuesProjection.ts";
import {
  atStep,
  awaitedApproval,
  labelOf,
  openClaude,
  progress,
  sessionName,
  sessionsOf,
  stageNamed,
  stagesOf,
  stepOf,
  turnsOf,
} from "../../projections/issuesSelectors.ts";
import {
  isAgentStage,
  isApproval,
  isCommandStage,
  isCommitStage,
  isMergeStage,
  type ApprovalType,
  type ClaudeOptions,
  type Effort,
  type Model,
  type Page,
  type PermissionMode,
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
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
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
import { Tooltip, TooltipContent, TooltipTrigger } from "./components/ui/tooltip.tsx";
import { isWritten, issueMarkdown, parseIssueMarkdown } from "./issueMarkdown.ts";
import { MarkdownEditor } from "./MarkdownEditor.tsx";
import { MarkdownView } from "./MarkdownView.tsx";
import { useCommands, useStore } from "./store.ts";
import { DOT, statusLabel, vscodeUrl, type Shade } from "./view.ts";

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

const agentStage = (issue: Issue, name: string | undefined): string | undefined => {
  const found = stageNamed(issue, name);
  return found && isAgentStage(found) ? found.name : undefined;
};

const stageSessions = (issue: Issue, stage: string): IssueStep[] =>
  sessionsOf(issue).filter((session) => session.step === stage);

function withAgentStage(issue: Issue, picked: Picked): Picked {
  if (picked.session) {
    const stage = agentStage(issue, picked.session.step);
    return stage ? { page: "stage", stage, session: picked.session } : picked;
  }
  const stage = picked.page === "stage" ? agentStage(issue, picked.stage) : undefined;
  return stage ? { ...picked, session: stageSessions(issue, stage).at(-1) } : picked;
}

function defaultPick(issue: Issue): Picked {
  if (issue.status === "new") {
    return { page: "issue" };
  }
  const merge = stagesOf(issue).find(isMergeStage)?.name;
  if (issue.status === "merged" || issue.merge?.running) {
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
    at?.status === "running" ? issue.steps.find(({ stepId }) => stepId === at.session) : undefined;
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

const setByEveryAgent = (stages: readonly WorkflowStage[], option: "model" | "effort") =>
  stages.length > 0 &&
  stages.every((stage) => !isAgentStage(stage) || stage.claude?.[option] !== undefined);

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
  const choose = (change: Partial<ClaudeOptions>) => setClaude({ ...claude, ...change });
  const unsaved = useRef<{ markdown: string; timer: ReturnType<typeof setTimeout> }>(undefined);
  const { issueNum } = issue;
  const save = (written: string) => WriteIssue({ issueNum, ...parseIssueMarkdown(written) });
  const cancel = () => {
    if (unsaved.current) {
      clearTimeout(unsaved.current.timer);
    }
    unsaved.current = undefined;
  };
  const change = (next: string) => {
    setMarkdown(next);
    const before = parseIssueMarkdown(markdown);
    const after = parseIssueMarkdown(next);
    if (before.title === after.title && before.prompt === after.prompt) {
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
  const written = parseIssueMarkdown(markdown);
  const startable = issue.status === "new";
  const ready = startable && isWritten(written);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready) {
      return;
    }
    cancel();
    SetupWorktree({ issueNum, ...written, claude, workflow: workflow?.id });
  };
  return (
    <form aria-label="Issue" className="flex min-h-0 flex-1 flex-col gap-3" onSubmit={submit}>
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
            <Button type="submit" size="sm" disabled={!ready || SetupWorktree.isInFlight}>
              {SetupWorktree.isInFlight && <LoaderIcon className="animate-spin" />}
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
  const command = useStore((state) => (runId ? state.runs[runId]?.command : undefined));
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-3" aria-label={label}>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">{children}</div>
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
        render={<Button variant="ghost" size="sm" className="font-normal text-muted-foreground" />}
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

function RunChanges({ issue, runId }: { issue: Issue; runId: string | undefined }) {
  const changes = issue.turns.find((turn) => turn.runId === runId)?.changes;
  if (!changes) {
    return null;
  }
  return (
    <Tooltip>
      <TooltipTrigger
        render={<Button variant="ghost" size="sm" className="font-normal text-muted-foreground" />}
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
      {issue.status !== "merged" ? (
        <Prompt key={issue.issueNum} issue={issue} />
      ) : (
        <pre className="m-0 font-sans text-sm whitespace-pre-wrap">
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
          <Action variant="outline" icon={<RotateCwIcon />} busy={restarting} onClick={restart}>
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

function disabledReasonOf(issue: Issue): string | undefined {
  return issue.status === "merged" ? "The issue is merged." : undefined;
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
      <Button variant={variant} onClick={() => SelectIssue({ issueNum, page: "stage", stage })}>
        Next: {labelOf(stage)}
      </Button>
    );
  }
  const disabledReason = disabledReasonOf(issue);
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
        <DropdownMenuItem onClick={() => onPick(undefined)}>New session</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SendToClaude({ issue, name }: { issue: Issue; name: string }) {
  const { RunIssueSession } = useCommands();
  const failed = stepOf(issue, name);
  if (failed?.status !== "failed" || failed.exit?.stopped || failed.output === undefined) {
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
      disabledReason={disabledReasonOf(issue)}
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
  if (!command) {
    return null;
  }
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
        if (!session) {
          return null;
        }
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
  if (turns.length === 0) {
    return null;
  }
  return (
    <section className="flex shrink-0 flex-col gap-1.5">
      <h3 className="m-0 text-xs font-medium text-muted-foreground">{AGENTS_USED}</h3>
      <div className="rounded-lg border">
        <AgentTurns issue={issue} turns={turns} />
      </div>
    </section>
  );
}

function StageSessions({ issue, stage, shown }: { issue: Issue; stage: string; shown: IssueStep }) {
  const { OpenSession, SelectIssue } = useCommands();
  const sessions = stageSessions(issue, stage);
  const { issueNum } = issue;
  const disabledReason = disabledReasonOf(issue);
  const start = () => {
    const found = stageNamed(issue, stage);
    const claude = { ...issue.claude, ...(found && isAgentStage(found) ? found.claude : {}) };
    OpenSession({ issueNum, stage, claude });
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="sm"
            className="font-normal text-muted-foreground"
            aria-label="Stage sessions"
          />
        }
      >
        <AgentStatus running={openClaude(shown) !== undefined} className="size-3.5" />
        {sessionName(issue, shown)}
        <ChevronDownIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="min-w-56">
        <DropdownMenuRadioGroup
          value={shown.stepId}
          onValueChange={(stepId: string) => SelectIssue({ issueNum, stepId })}
        >
          {sessions.toReversed().map((session) => {
            const running = openClaude(session) !== undefined;
            return (
              <DropdownMenuRadioItem key={session.stepId} value={session.stepId}>
                <AgentStatus running={running} className="size-3.5" />
                <span className="flex-1">{sessionName(issue, session)}</span>
                <span className="text-xs text-muted-foreground">{agentStatus(running)}</span>
              </DropdownMenuRadioItem>
            );
          })}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          disabled={OpenSession.isInFlight || Boolean(disabledReason)}
          title={disabledReason}
          onClick={start}
        >
          <PlusIcon />
          New session
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function useRunStage(issueNum: number, stage: string) {
  const { RunStage, SelectIssue } = useCommands();
  const run = () => {
    SelectIssue({ issueNum, page: "stage", stage });
    RunStage({ issueNum, stage });
  };
  return { run, busy: RunStage.isInFlight };
}

function AgentStagePage({
  issue,
  stage,
  session,
}: {
  issue: Issue;
  stage: string;
  session: IssueStep | undefined;
}) {
  const { run: start, busy } = useRunStage(issue.issueNum, stage);
  const disabledReason = disabledReasonOf(issue);
  return (
    <Shell
      label={labelOf(stage)}
      runId={session?.runId}
      tools={
        session && (
          <>
            <RunChanges issue={issue} runId={session.runId} />
            <StageSessions issue={issue} stage={stage} shown={session} />
          </>
        )
      }
      actions={
        <>
          {session && <SessionControls issue={issue} session={session} resumeLabel="Resume" />}
          {session?.status !== "running" && (
            <Action
              variant={session ? "outline" : "default"}
              icon={<PlayIcon />}
              busy={busy}
              disabled={Boolean(disabledReason)}
              title={disabledReason}
              onClick={start}
            >
              {session ? "Run again" : "Start"}
            </Action>
          )}
          <Next issue={issue} step={session} />
        </>
      }
    >
      {!session?.runId && <Failure step={session} />}
      <Terminal
        runId={session?.runId}
        start={session ? undefined : start}
        starting={busy}
        disabledReason={disabledReason}
      />
    </Shell>
  );
}

function LastMessage({
  markdown,
  reviewed,
  label,
  working,
  missing,
}: {
  markdown: string | undefined;
  reviewed: IssueStep | undefined;
  label: string;
  working: boolean;
  missing?: string;
}) {
  if (markdown) {
    return (
      <section aria-label={label} className="markdown-view min-h-0 flex-1 overflow-y-auto">
        <MarkdownView markdown={markdown} />
      </section>
    );
  }
  if (reviewed?.status === "done" || reviewed?.status === "skipped") {
    return missing ? <p className="m-0 text-muted-foreground">{missing}</p> : null;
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
    RunIssueSession({ issueNum, session: { stepId, sessionId }, claude, prompt });
    setFeedback("");
  };
  return (
    <form aria-label="Feedback" className="flex flex-1 flex-col gap-2" onSubmit={send}>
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
            disabled={working || Boolean(disabledReasonOf(issue))}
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
  const { LoadDiff } = useCommands();
  const missing = useMissingWorktree(issue);
  const { issueNum, worktree } = issue;
  const sha = stepOf(issue, "commit")?.sha;
  useEffect(() => {
    if (worktree) {
      LoadDiff({ issueNum });
    }
  }, [LoadDiff, issueNum, worktree]);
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
  const before = stagesOf(issue).find(({ onSuccess }) => onSuccess === stage)?.name;
  const reviewed = before === undefined ? undefined : stepOf(issue, before);
  const label = before === undefined ? "previous" : labelOf(before);
  const working = reviewed?.status === "running" || openClaude(reviewed) !== undefined;
  const pending = awaitedApproval(issue) === stage;
  const approved = !pending && stepOf(issue, stage)?.status === "done";
  const plan = type === "plan";
  const disabledReason =
    disabledReasonOf(issue) ??
    (pending ? undefined : `The ${label.toLowerCase()} stage has not finished.`) ??
    (plan && issue.plan === undefined ? "There is no plan to approve." : undefined);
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
        plan && !approved && reviewed?.sessionId ? (
          <Feedback issue={issue} reviewed={reviewed} label={label} working={working}>
            {approve}
          </Feedback>
        ) : (
          approve
        )
      }
    >
      {type === "review" ? (
        <>
          <ReviewDetails issue={issue} />
          {preview && <PreviewPanel issue={issue} />}
        </>
      ) : (
        <LastMessage
          markdown={plan ? issue.plan : reviewed?.message}
          reviewed={reviewed}
          label={label}
          working={working}
          missing={plan ? "Claude has not saved a plan. Ask for one below." : undefined}
        />
      )}
    </Shell>
  );
}

function StagePage({
  issue,
  stage,
  session,
}: {
  issue: Issue;
  stage: string;
  session: IssueStep | undefined;
}) {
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
  if (isAgentStage(found)) {
    return <AgentStagePage issue={issue} stage={stage} session={session} />;
  }
  if (isCommitStage(found)) {
    return <CommitPage issue={issue} stage={stage} />;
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
  const busy = disabledReasonOf(issue) !== undefined && session.status !== "running";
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

function SessionPanel({ issue, session }: { issue: Issue; session: IssueStep }) {
  return (
    <Shell
      label={sessionName(issue, session)}
      runId={session.runId}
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

const statusOf = (step: IssueStep | undefined): StepStatus => step?.status ?? "pending";

function Failure({ step }: { step: IssueStep | undefined }) {
  if (!step?.output || (step.status !== "failed" && step.status !== "pending")) {
    return null;
  }
  return <Output output={step.output} />;
}

function StepPanel({ issue, name }: { issue: Issue; name: string }) {
  const { RunStage, RestartStep } = useCommands();
  const step = stepOf(issue, name);
  const { issueNum } = issue;
  const open = openClaude(step);
  const start = () => RunStage({ issueNum, stage: name });
  const starting = RunStage.isInFlight || step?.status === "running";
  const disabledReason = disabledReasonOf(issue);
  return (
    <Shell
      label={labelOf(name)}
      runId={step?.runId}
      actions={
        <>
          <Controls
            runId={open}
            start={start}
            restart={() => open && RestartStep({ issueNum, step: name, runIds: [open] })}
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

function CommitPage({ issue, stage }: { issue: Issue; stage: string }) {
  const { RunStage } = useCommands();
  const step = stepOf(issue, stage);
  const { issueNum } = issue;
  const running = step?.status === "running";
  return (
    <Shell
      label={labelOf(stage)}
      actions={
        <>
          {!running && (
            <SessionMenu
              issue={issue}
              label="Commit and rebase"
              busy={RunStage.isInFlight}
              disabledReason={disabledReasonOf(issue)}
              prominent={statusOf(step) === "pending"}
              onPick={(session) => RunStage({ issueNum, stage, session: session?.stepId ?? "new" })}
            />
          )}
          <SendToClaude issue={issue} name={stage} />
          <Next issue={issue} step={step} />
        </>
      }
    >
      {step?.status === "skipped" && (
        <p className="m-0 text-muted-foreground">There was nothing to commit or rebase.</p>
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
  if (!worktree) {
    return <p className="m-0 text-muted-foreground">Start the issue first.</p>;
  }
  if (worktrees && !worktrees.includes(worktree)) {
    return (
      <p className="m-0 text-muted-foreground">
        The worktree <code className="font-mono text-xs">{worktree}</code> is gone.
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
    <section className="flex min-h-80 flex-1 flex-col gap-2" aria-label="Preview">
      <div className="flex items-center gap-2">
        <h3 className="m-0 text-xs font-medium text-muted-foreground">Preview</h3>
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
  const merged = issue.status === "merged";
  if (!merged && missing) {
    return <Shell label={labelOf(stage)}>{missing}</Shell>;
  }
  const start = () => RunStage({ issueNum: issue.issueNum, stage });
  const startable = !merged && !merge?.running;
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
    <DropdownMenuItem disabled={busy} onClick={run}>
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
        .filter(isAgentStage)
        .map(({ name }) => (
          <StageItem key={name} issueNum={issueNum} stage={name} />
        ))}
      <DropdownMenuItem disabled={OpenSession.isInFlight} onClick={() => OpenSession({ issueNum })}>
        Empty session
      </DropdownMenuItem>
    </>
  );
}

function NewSession({ issue }: { issue: Issue }) {
  const disabledReason =
    issue.status === "new" ? "Start the issue first." : disabledReasonOf(issue);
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
    if (issue.merge?.running) {
      return "active";
    }
    return issue.merge ? "failed" : "planned";
  }
  return STATUS_SHADE[statusOf(stepOf(issue, stage))];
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
  page === "issue" || issue.worktree ? undefined : "Start the issue first.";

function stageAgent(issue: Issue, stage: string): string | undefined {
  const found = stageNamed(issue, stage);
  if (!found) {
    return undefined;
  }
  if (isApproval(found)) {
    return "You";
  }
  const model = found.claude?.model ?? issue.claude?.model;
  return isAgentStage(found) && model ? MODELS[model] : undefined;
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
      {staged && <span className="text-xs text-muted-foreground">{stageAgent(issue, stage)}</span>}
    </Row>
  );
}

function reviewApproval(issue: Issue, stage: string): boolean {
  const found = stageNamed(issue, stage);
  return found !== undefined && isApproval(found) && found.approval === "review";
}

function spotOf(issue: Issue, session: IssueStep): Spot | undefined {
  const latest = issue.turns.findLast((turn) => turn.session === session.stepId);
  const commit = stagesOf(issue).find(isCommitStage)?.name;
  if (commit && latest && turnsOf(issue, "commit").includes(latest)) {
    return { page: "stage", stage: commit };
  }
  return stageNamed(issue, session.step) ? { page: "stage", stage: session.step } : undefined;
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
    if (pinned && label && advanced) {
      SelectIssue({ issueNum });
    }
  }, [SelectIssue, issueNum, label, pinned]);
  if (!issue) {
    return null;
  }
  const session = sessionsOf(issue).find((candidate) => candidate.stepId === stepId);
  const staged =
    page !== "stage" || (stage !== undefined && stageNamed(issue, stage) !== undefined);
  const picked = withAgentStage(
    issue,
    page && staged ? { page, stage } : session ? { session } : defaultPick(issue),
  );
  return (
    <article className="flex h-full flex-col" aria-label={issue.title || "New issue"}>
      <header className="flex h-12 shrink-0 items-center gap-2 border-b pr-2 pl-5">
        <h1 className="m-0 min-w-0 truncate text-base font-medium">{issue.title || "New issue"}</h1>
        <span className="shrink-0 text-sm text-muted-foreground">{label}</span>
        <Button
          variant="ghost"
          size="icon-sm"
          className="ml-auto"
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
            <StagePage
              key={picked.session?.stepId ?? picked.stage}
              issue={issue}
              stage={picked.stage}
              session={picked.session}
            />
          )}
          {picked.page === undefined && picked.session && (
            <SessionPanel key={picked.session.stepId} issue={issue} session={picked.session} />
          )}
        </div>
      </div>
    </article>
  );
}
