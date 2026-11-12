import { cn } from "cn";
import { LoaderIcon, PlusIcon, XIcon } from "lucide-react";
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
  claudeSessionOf,
  committed,
  currentPhase,
  needsRebase,
  nextPhase,
  openClaude,
  progress,
  sessionName,
  sessionsOf,
  stepOf,
  type Issue,
  type IssueStep,
  type Phase,
  type Preview,
  type StepStatus,
} from "../../events/projection.ts";
import type {
  CheckedStep,
  ClaudeOptions,
  Effort,
  MergeCheck,
  Model,
  Page,
  PermissionMode,
  ProjectCommand,
} from "../../events/schema.ts";
import { Button } from "./components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./components/ui/dropdown-menu.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./components/ui/select.tsx";
import { DOT, type Shade } from "./Graph.tsx";
import { isWritten, issueMarkdown, parseIssueMarkdown } from "./issueMarkdown.ts";
import { MarkdownEditor } from "./MarkdownEditor.tsx";
import { useCommands, useStore } from "./store.ts";
import { exitMessage, statusLabel, vscodeUrl } from "./view.ts";

type Section = Exclude<Page, "issue"> | "sessions";

const SECTIONS: readonly Section[] = [
  "setup",
  "sessions",
  "format",
  "lint",
  "test",
  "review",
  "commit",
  "rebase",
  "merge",
];

const LABELS: Record<Page | "sessions", string> = {
  issue: "Issue",
  setup: "Setup",
  sessions: "Sessions",
  format: "Format",
  lint: "Lint",
  test: "Tests",
  review: "Review",
  commit: "Commit",
  rebase: "Rebase",
  merge: "Merge",
};

type StepPage = ProjectCommand | "commit";

const STEP_PAGES: readonly Page[] = ["setup", "format", "lint", "test", "commit"];

const isStepPage = (page: Page): page is StepPage => STEP_PAGES.includes(page);

const sectionsOf = (issue: Issue, mergeCheck: MergeCheck | undefined): Section[] =>
  SECTIONS.filter((section) => section !== "rebase" || needsRebase(issue, mergeCheck));

const useMergeCheck = (issueNum: number) => useStore((state) => state.mergeChecks[issueNum]);

function useLoadMergeCheck(issue: Issue) {
  const { LoadMergeCheck } = useCommands();
  const trunk = useStore((state) => state.trunk);
  const { issueNum } = issue;
  const checkable = issue.status === "open" && Boolean(issue.branch);
  const label = statusLabel(issue);
  useEffect(() => {
    if (checkable) LoadMergeCheck({ issueNum });
  }, [LoadMergeCheck, issueNum, checkable, label, trunk]);
}

type Picked = { page: Page; session?: undefined } | { page?: undefined; session: IssueStep };

function defaultPick(issue: Issue, mergeCheck: MergeCheck | undefined): Picked {
  if (issue.status === "new") return { page: "issue" };
  if (issue.status === "merged" || issue.merge?.running) return { page: "merge" };
  const status = progress(issue);
  if (status === "done") return { page: needsRebase(issue, mergeCheck) ? "rebase" : "merge" };
  if (status === "waiting" && nextPhase(issue) === "commit") return { page: "review" };
  const { phase } = currentPhase(issue);
  if (phase !== "agent") return { page: phase };
  const session = agentOf(issue);
  return session ? { session } : { page: "setup" };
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

function Choice<T extends string>({
  name,
  labels,
  value,
  onChange,
}: {
  name: string;
  labels: Record<T, string>;
  value: T | undefined;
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
        <SelectItem value={null}>Default</SelectItem>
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

function Prompt({ issue }: { issue: Issue }) {
  const { SetupWorktree, WriteIssue } = useCommands();
  const last = useStore((state) => state.claude);
  const [markdown, setMarkdown] = useState(() => issueMarkdown(issue));
  const [claude, setClaude] = useState<ClaudeOptions>(last);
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
  if (issue.status !== "new")
    return issue.prompt.trim() ? (
      <pre className="m-0 rounded-lg border bg-card px-3 py-2.5 font-sans text-sm whitespace-pre-wrap">
        {issue.prompt}
      </pre>
    ) : (
      <p className="text-muted-foreground">No description.</p>
    );
  const written = parseIssueMarkdown(markdown);
  const ready = isWritten(written);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    cancel();
    SetupWorktree({ issueNum, ...written, claude });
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
        <Choice
          name="Model"
          labels={MODELS}
          value={claude.model}
          onChange={(model) => choose({ model })}
        />
        <Choice
          name="Effort"
          labels={EFFORTS}
          value={claude.effort}
          onChange={(effort) => choose({ effort })}
        />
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

function IssueTitle({ issue }: { issue: Issue }) {
  return (
    <h2
      className={cn("mt-0 mb-3 text-base font-semibold", !issue.title && "text-muted-foreground")}
    >
      {issue.title || "Issue"}
    </h2>
  );
}

function Card({ children }: { children: ReactNode }) {
  return <div className="rounded-lg border bg-card px-4 py-3">{children}</div>;
}

function Terminal({ runId }: { runId: string }) {
  const run = useStore((state) => state.runs[runId]);
  if (!run) return <p className="text-muted-foreground">Starting…</p>;
  return (
    <div className="h-[calc(100vh-180px)] min-h-80 overflow-hidden rounded-lg bg-[#282c34] p-1.5 [&_.terminal]:h-full">
      <SessionTerminal runId={runId} running={run === "running"} />
    </div>
  );
}

function Output({ output }: { output: string }) {
  return (
    <pre className="m-0 mt-3 max-h-60 overflow-auto rounded-md bg-muted px-3 py-2 font-mono text-xs whitespace-pre-wrap">
      {output}
    </pre>
  );
}

function Actions({ children }: { children: ReactNode }) {
  return <div className="mt-3 flex gap-2 empty:hidden">{children}</div>;
}

function Action({
  busy,
  disabled,
  children,
  ...props
}: ComponentProps<typeof Button> & { busy: boolean }) {
  return (
    <Button disabled={disabled || busy} {...props}>
      {busy && <LoaderIcon className="animate-spin" />}
      {children}
    </Button>
  );
}

function blockedBy(issue: Issue): string | undefined {
  return issue.status === "merged" ? "The issue is merged." : undefined;
}

function Next({ issue, phase, session }: { issue: Issue; phase: Phase; session?: IssueStep }) {
  const { RunProjectCommand, ImplementIssue, SelectIssue } = useCommands();
  const mergeCheck = useMergeCheck(issue.issueNum);
  const current = currentPhase(issue);
  if (current.phase !== phase || (session && issue.agent !== session.stepId)) return null;
  if (current.status === "running" || current.status === "pending") return null;
  const next = nextPhase(issue);
  if (!next && current.status === "failed") return null;
  const { issueNum } = issue;
  const variant = current.status === "failed" ? "outline" : "default";
  if (next === "commit" || !next) {
    if (progress(issue) === "running") return null;
    const page = next ? "review" : needsRebase(issue, mergeCheck) ? "rebase" : "merge";
    return (
      <Button variant={variant} onClick={() => SelectIssue({ issueNum, page })}>
        Next: {LABELS[page]}
      </Button>
    );
  }
  const blocked = blockedBy(issue);
  return (
    <Action
      variant={variant}
      busy={next === "agent" ? ImplementIssue.isInFlight : RunProjectCommand.isInFlight}
      disabled={Boolean(blocked)}
      title={blocked}
      onClick={() =>
        next === "agent"
          ? ImplementIssue({ issueNum })
          : RunProjectCommand({ issueNum, command: next })
      }
    >
      Next: {next === "agent" ? "Implement" : LABELS[next]}
    </Action>
  );
}

function sendBlockedBy(
  issue: Issue,
  failed: IssueStep,
  session: IssueStep | undefined,
): string | undefined {
  if (failed.output === undefined) return "The step has no output to send.";
  if (!session?.sessionId) return "No session has started Claude.";
  if (openClaude(session)) return "Claude is still working in the session.";
  return blockedBy(issue);
}

function SendToClaude({ issue, name }: { issue: Issue; name: CheckedStep }) {
  const { ResumeSession } = useCommands();
  const failed = stepOf(issue, name);
  if (failed?.status !== "failed") return null;
  const session = claudeSessionOf(issue);
  const unsent = sendBlockedBy(issue, failed, session);
  return (
    <Action
      busy={ResumeSession.isInFlight}
      disabled={Boolean(unsent)}
      title={unsent}
      onClick={() =>
        session?.sessionId &&
        failed.output !== undefined &&
        ResumeSession({
          issueNum: issue.issueNum,
          stepId: session.stepId,
          sessionId: session.sessionId,
          claude: session.claude,
          failure: { step: name, output: failed.output },
        })
      }
    >
      Send to Claude
    </Action>
  );
}

function RunButton({ issue, name }: { issue: Issue; name: StepPage }) {
  const { RunProjectCommand, CommitIssue } = useCommands();
  const step = stepOf(issue, name);
  if (step?.status === "running") return null;
  const blocked = blockedBy(issue);
  const { issueNum } = issue;
  return (
    <Action
      variant={statusOf(step) === "pending" ? "default" : "outline"}
      busy={name === "commit" ? CommitIssue.isInFlight : RunProjectCommand.isInFlight}
      disabled={Boolean(blocked)}
      title={blocked}
      onClick={() =>
        name === "commit"
          ? CommitIssue({ issueNum })
          : RunProjectCommand({ issueNum, command: name })
      }
    >
      {step ? "Run again" : `Run ${LABELS[name].toLowerCase()}`}
    </Action>
  );
}

function sessionMessage(session: IssueStep): string {
  const open = openClaude(session) !== undefined;
  switch (session.status) {
    case "pending":
    case "skipped":
      return "Not started.";
    case "running":
      if (session.step !== "rebase") return open ? "Claude is working." : "Starting…";
      if (!session.sessionId) return "Rebasing the branch.";
      return open
        ? "The rebase stopped on conflicts. Claude resolves them and continues the rebase; the session ends when its turn ends with no rebase in progress."
        : "The rebase is still stopped on conflicts. Resume Claude to finish it, or abort the rebase.";
    case "done":
      if (session.step === "rebase") return "Rebased.";
      return "Claude finished its turn. Resume it to ask for more.";
    case "failed":
      return session.output ?? exitMessage(session);
  }
}

function SessionPanel({ issue, session }: { issue: Issue; session: IssueStep }) {
  const { ResumeSession, ContinueRebase, CancelRebase } = useCommands();
  const ref = { issueNum: issue.issueNum, stepId: session.stepId };
  const { sessionId, onto, claude } = session;
  const open = openClaude(session);
  const busy = blockedBy(issue) !== undefined && session.status !== "running";
  const resumable = sessionId !== undefined && !open && !busy;
  const rebase = session.step === "rebase";
  const abortable = rebase && session.status === "running" && sessionId;
  const resume = () => {
    if (!sessionId) return;
    if (!rebase) ResumeSession({ ...ref, sessionId, claude });
    else if (onto) ContinueRebase({ ...ref, sessionId, onto, claude });
  };
  const done = session.status === "done";
  return (
    <div className="flex flex-col gap-3">
      <Card>
        <p className="m-0 text-muted-foreground">{sessionMessage(session)}</p>
        <Actions>
          {done && <Next issue={issue} phase="agent" session={session} />}
          {resumable && (
            <Action
              variant={done ? "outline" : "default"}
              busy={rebase ? ContinueRebase.isInFlight : ResumeSession.isInFlight}
              onClick={resume}
            >
              Resume Claude
            </Action>
          )}
          {abortable && (
            <Action
              variant="outline"
              busy={CancelRebase.isInFlight}
              onClick={() => CancelRebase({ ...ref, runIds: open ? [open] : [] })}
            >
              Abort rebase
            </Action>
          )}
        </Actions>
      </Card>
      {session.runId && <Terminal runId={session.runId} />}
    </div>
  );
}

const statusOf = (step: IssueStep | undefined): StepStatus => step?.status ?? "pending";

function fixing(step: IssueStep | undefined): string | undefined {
  return step?.status === "pending" && step.output
    ? "Failed last time; the agent was sent back. Run it again once its turn ends."
    : undefined;
}

function Failure({ step }: { step: IssueStep | undefined }) {
  if (!step?.output || (step.status !== "failed" && step.status !== "pending")) return null;
  return <Output output={step.output} />;
}

function setupMessage(step: IssueStep | undefined, command: string | undefined): ReactNode {
  switch (statusOf(step)) {
    case "pending":
      return "Not started.";
    case "running":
      return command ? `Running ${command}.` : "Setting up the worktree.";
    case "done":
      return "The worktree is set up.";
    case "skipped":
      return "Skipped: project.config.ts sets no setup command.";
    case "failed":
      return "Failed.";
  }
}

function checkMessage(
  name: "format" | "lint" | "test",
  step: IssueStep | undefined,
  command: string | undefined,
): ReactNode {
  const script = command ?? `pnpm ${name}`;
  switch (statusOf(step)) {
    case "pending":
      return fixing(step) ?? `Runs ${script} in the worktree when you start it.`;
    case "running":
      return `Running ${script}.`;
    case "done":
      return "Passed.";
    case "skipped":
      return `Skipped: the worktree's package.json has no ${name} script and project.config.ts sets no ${name} command.`;
    case "failed":
      return "Failed.";
  }
}

function commitMessage(step: IssueStep | undefined): ReactNode {
  switch (statusOf(step)) {
    case "pending":
      return (
        fixing(step) ??
        "Stages the worktree's changes and has a Sonnet Claude commit them, hooks included."
      );
    case "running":
      return "Claude is committing.";
    case "skipped":
      return "Nothing to commit.";
    case "done":
      return (
        <>
          Committed as <code className="font-mono text-xs">{step?.sha?.slice(0, 7)}</code>.
        </>
      );
    case "failed":
      return "The commit failed.";
  }
}

function StepPanel({ issue, name }: { issue: Issue; name: StepPage }) {
  const repository = useStore((state) => state.repository);
  const step = stepOf(issue, name);
  const message =
    name === "setup"
      ? setupMessage(step, repository?.setup)
      : name === "commit"
        ? commitMessage(step)
        : checkMessage(name, step, repository?.[name]);
  return (
    <div className="flex flex-col gap-3">
      <Card>
        <p className="m-0 text-muted-foreground">{message}</p>
        <Failure step={step} />
        <Actions>
          {name !== "setup" && <SendToClaude issue={issue} name={name} />}
          <Next issue={issue} phase={name} />
          <RunButton issue={issue} name={name} />
        </Actions>
      </Card>
      {step?.runId && <Terminal runId={step.runId} />}
    </div>
  );
}

function Worktree({
  issue,
  children,
}: {
  issue: Issue;
  children: (worktree: string) => ReactNode;
}) {
  const worktrees = useStore((state) => state.repository?.worktrees);
  const { worktree } = issue;
  if (!worktree) return <p className="text-muted-foreground">Start the issue first.</p>;
  if (worktrees && !worktrees.includes(worktree))
    return (
      <p className="text-muted-foreground">
        The worktree <code className="font-mono text-xs">{worktree}</code> is gone.
      </p>
    );
  return children(worktree);
}

const previewMessage = ({ running, finished, exitCode, reason }: Preview) =>
  running
    ? "The preview is running."
    : finished
      ? "The preview finished."
      : `The preview exited: ${reason ?? exitCode}.`;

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

function Review({ issue }: { issue: Issue }) {
  const { PreviewIssue, CommitIssue, LoadDiff } = useCommands();
  const command = useStore((state) => state.repository?.preview);
  const { issueNum, worktree, preview } = issue;
  const blocked = blockedBy(issue);
  useEffect(() => {
    if (worktree) LoadDiff({ issueNum });
  }, [LoadDiff, issueNum, worktree]);
  return (
    <Worktree issue={issue}>
      {(worktree) => (
        <div className="flex flex-col gap-3">
          <Card>
            <p className="m-0 mb-3 text-muted-foreground">
              The worktree is at <code className="font-mono text-xs">{worktree}</code>.
            </p>
            <Actions>
              {nextPhase(issue) === "commit" && (
                <Action
                  busy={CommitIssue.isInFlight}
                  disabled={Boolean(blocked)}
                  title={blocked}
                  onClick={() => CommitIssue({ issueNum: issue.issueNum })}
                >
                  Next: Commit
                </Action>
              )}
              <Button variant="outline" render={<a href={vscodeUrl(worktree)} />}>
                Open in VS Code
              </Button>
            </Actions>
          </Card>
          <Card>
            <p className="m-0 mb-3 text-muted-foreground">
              {preview ? (
                previewMessage(preview)
              ) : (
                <>
                  Preview runs <code className="font-mono text-xs">{command}</code> in the worktree
                  with an empty database. A preview already running is stopped first.
                </>
              )}
            </p>
            <Action
              variant="outline"
              busy={PreviewIssue.isInFlight}
              onClick={() => PreviewIssue({ issueNum: issue.issueNum })}
            >
              {preview?.running ? "Restart preview" : preview ? "Preview again" : "Preview"}
            </Action>
          </Card>
          {preview?.runId ? (
            <Terminal runId={preview.runId} />
          ) : (
            preview?.running && <p className="text-muted-foreground">Starting…</p>
          )}
        </div>
      )}
    </Worktree>
  );
}

function RebasePage({ issue }: { issue: Issue }) {
  const { RebaseIssue } = useCommands();
  const mergeCheck = useMergeCheck(issue.issueNum);
  useLoadMergeCheck(issue);
  const rebase = needsRebase(issue, mergeCheck);
  const onto = mergeCheck?.onto ?? "the trunk";
  const blocked = blockedBy(issue);
  return (
    <Worktree issue={issue}>
      {() => (
        <Card>
          <p className="m-0 text-muted-foreground">
            {rebase
              ? `The branch conflicts with ${onto}. A rebase session rebases it onto ${onto} and has Claude resolve the conflicts.`
              : `The branch merges into ${onto} without a rebase.`}
          </p>
          <Actions>
            {rebase && (
              <Action
                busy={RebaseIssue.isInFlight}
                onClick={() => RebaseIssue({ issueNum: issue.issueNum })}
                disabled={Boolean(blocked)}
                title={blocked}
              >
                Rebase
              </Action>
            )}
          </Actions>
        </Card>
      )}
    </Worktree>
  );
}

function mergeMessage(issue: Issue, into: string, mergeCheck: MergeCheck | undefined): ReactNode {
  const { merge } = issue;
  if (merge?.running) return `Merging into ${into}.`;
  if (merge?.reason) return merge.reason;
  if (merge?.exit) return `The merge exited: ${merge.exit.reason ?? merge.exit.exitCode}.`;
  if (mergeCheck && !mergeCheck.mergeable)
    return `The branch conflicts with ${mergeCheck.onto}. Rebase it to merge.`;
  if (mergeCheck)
    return `The branch merges cleanly into ${mergeCheck.onto} at ${mergeCheck.sha.slice(0, 7)}.`;
  return `Merges the branch into ${into} with git merge.`;
}

function unmergeable(issue: Issue, mergeCheck: MergeCheck | undefined): string | undefined {
  if (issue.status === "merged" || issue.merge?.running) return undefined;
  if (needsRebase(issue, mergeCheck)) return "Rebase the branch first.";
  if (mergeCheck?.head === issue.base) return "Commit the work first.";
  return undefined;
}

function MergePage({ issue }: { issue: Issue }) {
  const { MergeIssue } = useCommands();
  const target = useStore((state) => state.repository?.mainBranch ?? "main");
  const mergeCheck = useMergeCheck(issue.issueNum);
  useLoadMergeCheck(issue);
  const { merge } = issue;
  const into = merge?.into ?? target;
  const blocked = unmergeable(issue, mergeCheck);
  if (issue.status === "merged")
    return (
      <div className="flex flex-col gap-3">
        <Card>
          <p className="m-0 text-muted-foreground">
            Merged into {into}
            {merge?.sha && (
              <>
                {" "}
                at <code className="font-mono text-xs">{merge.sha.slice(0, 7)}</code>
              </>
            )}
            .
          </p>
        </Card>
        {merge?.runId && <Terminal runId={merge.runId} />}
      </div>
    );
  return (
    <Worktree issue={issue}>
      {() => (
        <div className="flex flex-col gap-3">
          <Card>
            <p className="m-0 text-muted-foreground">{mergeMessage(issue, into, mergeCheck)}</p>
            {!merge?.running && (
              <Actions>
                <Action
                  busy={MergeIssue.isInFlight}
                  onClick={() => MergeIssue({ issueNum: issue.issueNum })}
                  disabled={Boolean(blocked)}
                  title={blocked}
                >
                  {merge ? "Merge again" : "Merge"}
                </Action>
              </Actions>
            )}
          </Card>
          {merge?.runId && <Terminal runId={merge.runId} />}
        </div>
      )}
    </Worktree>
  );
}

function NewSessionItems({ issueNum }: { issueNum: number }) {
  const { ImplementIssue, StartSession } = useCommands();
  return (
    <>
      <DropdownMenuItem
        disabled={ImplementIssue.isInFlight}
        onClick={() => ImplementIssue({ issueNum })}
      >
        Implement issue
      </DropdownMenuItem>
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
        <NewSessionItems issueNum={issue.issueNum} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type Pick = { page?: Page; stepId?: string };

const DOT_X = 12;
const TEXT = 24;

const STATUS_SHADE: Record<StepStatus, Shade> = {
  pending: "planned",
  running: "active",
  done: "done",
  failed: "failed",
  skipped: "commit",
};

function pageShade(issue: Issue, page: Page): Shade {
  switch (page) {
    case "issue":
      return issue.status === "new" ? "planned" : "done";
    case "review":
      return committed(issue) ? "done" : "planned";
    case "rebase": {
      const session = agentOf(issue);
      return session?.step === "rebase" ? STATUS_SHADE[session.status] : "planned";
    }
    case "merge":
      if (issue.status === "merged") return "done";
      if (issue.merge?.running) return "active";
      return issue.merge ? "failed" : "planned";
    default:
      return STATUS_SHADE[statusOf(stepOf(issue, page))];
  }
}

function Dot({ shade }: { shade: Shade }) {
  return (
    <span
      aria-hidden
      className={cn(
        "pointer-events-none absolute top-1/2 z-20 size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full",
        DOT[shade],
      )}
      style={{ left: DOT_X }}
    />
  );
}

function Row({
  label,
  shade,
  current,
  dim,
  blocked,
  nested,
  onPick,
  children,
}: {
  label: string;
  shade: Shade;
  current: boolean;
  dim: boolean;
  blocked?: string;
  nested?: boolean;
  onPick: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="relative flex h-8 items-center">
      <Dot shade={shade} />
      <button
        type="button"
        className={cn(
          "flex h-7 min-w-0 flex-1 items-center gap-2 rounded-lg pr-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring enabled:hover:bg-muted/60 disabled:cursor-default",
          current && "bg-muted enabled:hover:bg-muted",
          dim && "text-muted-foreground/50",
        )}
        style={{ paddingLeft: nested ? TEXT + 12 : TEXT }}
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

function blockedPage(
  issue: Issue,
  page: Page,
  mergeCheck: MergeCheck | undefined,
): string | undefined {
  if (page === "issue") return undefined;
  if (!issue.worktree) return "Start the issue first.";
  return page === "merge" ? unmergeable(issue, mergeCheck) : undefined;
}

function PageRow({
  issue,
  page,
  picked,
  dim,
  onPick,
}: {
  issue: Issue;
  page: Page;
  picked: Picked;
  dim: boolean;
  onPick: (next: Pick) => void;
}) {
  const mergeCheck = useMergeCheck(issue.issueNum);
  return (
    <Row
      label={LABELS[page]}
      shade={pageShade(issue, page)}
      current={picked.page === page}
      dim={dim}
      blocked={blockedPage(issue, page, mergeCheck)}
      onPick={() => onPick({ page })}
    >
      {page === "review" && issue.worktree && <DiffStat issueNum={issue.issueNum} />}
    </Row>
  );
}

function SessionRow({
  issue,
  session,
  active,
  dim,
  onPick,
}: {
  issue: Issue;
  session: IssueStep;
  active: boolean;
  dim: boolean;
  onPick: (next: Pick) => void;
}) {
  return (
    <Row
      nested
      label={sessionName(issue, session)}
      shade={STATUS_SHADE[session.status]}
      current={active}
      dim={dim}
      onPick={() => onPick({ stepId: session.stepId })}
    />
  );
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
  const sections = sectionsOf(issue, useMergeCheck(issue.issueNum));
  const sessions = sessionsOf(issue);
  const pickedSession = picked.session;
  const reached = pickedSession
    ? sections.indexOf("sessions")
    : sections.findIndex((section) => section === picked.page);
  const reachedSession = pickedSession
    ? sessions.findIndex((session) => session.stepId === pickedSession.stepId)
    : sessions.length;
  return (
    <nav
      className="relative sticky top-4 flex w-48 shrink-0 flex-col self-start font-system text-[13px]"
      aria-label="Steps"
    >
      <span
        aria-hidden
        className="pointer-events-none absolute top-4 bottom-4 z-10 w-px bg-border"
        style={{ left: DOT_X }}
      />
      <PageRow {...at} page="issue" dim={false} />
      {sections.map((section, index) =>
        section === "sessions" ? (
          <div key={section} className="flex flex-col">
            <div
              className="group flex h-8 items-center gap-2 pr-1 text-xs font-medium text-muted-foreground"
              style={{ paddingLeft: TEXT }}
            >
              <span className="flex-1">{LABELS.sessions}</span>
              <NewSession issue={issue} />
            </div>
            {sessions.map((session, position) => (
              <SessionRow
                key={session.stepId}
                issue={issue}
                session={session}
                active={position === reachedSession}
                dim={index > reached || (index === reached && position > reachedSession)}
                onPick={onPick}
              />
            ))}
          </div>
        ) : (
          <PageRow key={section} {...at} page={section} dim={index > reached} />
        ),
      )}
    </nav>
  );
}

const heading = (issue: Issue, picked: Picked) =>
  picked.page ? LABELS[picked.page] : sessionName(issue, picked.session);

export function IssueView({ issueNum }: { issueNum: number }) {
  const issue = useStore((state) => state.issues[issueNum]);
  const page = useStore((state) => state.page);
  const stepId = useStore((state) => state.stepId);
  const mergeCheck = useMergeCheck(issueNum);
  const { LoadRepository, SelectIssue, CloseIssueView } = useCommands();
  const worktree = issue?.worktree;
  const label = issue ? statusLabel(issue) : undefined;
  const seen = useRef({ issueNum, label });
  useEffect(() => {
    LoadRepository();
  }, [LoadRepository, issueNum, worktree]);
  const pinned = page !== undefined || stepId !== undefined;
  useEffect(() => {
    const before = seen.current;
    seen.current = { issueNum, label };
    const advanced = before.issueNum === issueNum && before.label && label !== before.label;
    if (pinned && label && advanced) SelectIssue({ issueNum });
  }, [SelectIssue, issueNum, label, pinned]);
  if (!issue) return null;
  const session = sessionsOf(issue).find((candidate) => candidate.stepId === stepId);
  const picked: Picked = page ? { page } : session ? { session } : defaultPick(issue, mergeCheck);
  const editing = picked.page === "issue" && issue.status === "new";
  return (
    <article
      className={cn("relative px-5 py-4", editing && "h-full")}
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
      <div className={cn("flex gap-5", editing && "h-full")}>
        <Nav
          key={issue.issueNum}
          issue={issue}
          picked={picked}
          onPick={(next) => SelectIssue({ issueNum, ...next })}
        />
        <section
          className={cn("min-w-0 flex-1", editing && "flex flex-col")}
          aria-label={heading(issue, picked)}
        >
          {editing ? null : picked.page === "issue" ? (
            <IssueTitle issue={issue} />
          ) : (
            <h2 className="mt-0 mb-3 flex items-baseline gap-2 text-base font-semibold">
              {heading(issue, picked)}
              {picked.page === "review" && <DiffStat issueNum={issue.issueNum} />}
              {picked.page === "review" && issue.worktree && (
                <RefreshDiff issueNum={issue.issueNum} />
              )}
            </h2>
          )}
          {picked.page === "issue" && <Prompt key={issue.issueNum} issue={issue} />}
          {picked.page && isStepPage(picked.page) && <StepPanel issue={issue} name={picked.page} />}
          {picked.page === "review" && <Review issue={issue} />}
          {picked.page === "rebase" && <RebasePage issue={issue} />}
          {picked.page === "merge" && <MergePage issue={issue} />}
          {picked.session && <SessionPanel issue={issue} session={picked.session} />}
        </section>
      </div>
    </article>
  );
}
