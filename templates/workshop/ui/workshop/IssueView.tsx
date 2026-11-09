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
  stageOf,
  STAGES,
  stillRunning,
  type Issue,
  type Phase,
  type Preview,
  type Session,
  type Stage,
  type StageStatus,
} from "../../events/projection.ts";
import type {
  CheckedStage,
  ClaudeOptions,
  Effort,
  Model,
  PermissionMode,
  SessionKind,
  StageName,
  Step,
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

type Section = Exclude<Step, "issue"> | "sessions";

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

const LABELS: Record<Step | "sessions", string> = {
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

const isStage = (name: string): name is StageName => (STAGES as readonly string[]).includes(name);

function sectionsOf(issue: Issue): Section[] {
  return SECTIONS.filter((section) => {
    if (section === "rebase") return needsRebase(issue);
    return !isStage(section) || stageOf(issue, section) !== undefined;
  });
}

type Picked = { step: Step; session?: undefined } | { step?: undefined; session: Session };

function defaultPick(issue: Issue): Picked {
  if (issue.status === "new") return { step: "issue" };
  if (issue.status === "merged" || issue.merge?.running) return { step: "merge" };
  const status = progress(issue);
  if (status === "done") return { step: needsRebase(issue) ? "rebase" : "merge" };
  if (status === "waiting" && nextPhase(issue) === "commit") return { step: "review" };
  const { phase } = currentPhase(issue);
  if (phase !== "agent") return { step: phase };
  const session = agentOf(issue);
  return session ? { session } : { step: "setup" };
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
  const { ImplementIssue, WriteIssue } = useCommands();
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
    ImplementIssue({ issueNum, ...written, claude });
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
        <Button type="submit" size="sm" disabled={!ready || ImplementIssue.isInFlight}>
          {ImplementIssue.isInFlight && <LoaderIcon className="animate-spin" />}
          Implement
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

function Next({ issue, phase, session }: { issue: Issue; phase: Phase; session?: Session }) {
  const { RunStage, StartSession, SelectIssue } = useCommands();
  const current = currentPhase(issue);
  if (current.phase !== phase || (session && agentOf(issue)?.sessionNum !== session.sessionNum))
    return null;
  if (current.status === "running" || current.status === "pending") return null;
  const next = nextPhase(issue);
  if (!next && current.status === "failed") return null;
  const { issueNum } = issue;
  const variant = current.status === "failed" ? "outline" : "default";
  if (next === "commit" || !next) {
    if (progress(issue) === "running") return null;
    const step = next ? "review" : needsRebase(issue) ? "rebase" : "merge";
    return (
      <Button variant={variant} onClick={() => SelectIssue({ issueNum, step })}>
        Next: {LABELS[step]}
      </Button>
    );
  }
  const blocked = blockedBy(issue);
  return (
    <Action
      variant={variant}
      busy={next === "agent" ? StartSession.isInFlight : RunStage.isInFlight}
      disabled={Boolean(blocked)}
      title={blocked}
      onClick={() =>
        next === "agent"
          ? StartSession({ issueNum, kind: "implement" })
          : RunStage({ issueNum, stage: next })
      }
    >
      Next: {next === "agent" ? "Implement" : LABELS[next]}
    </Action>
  );
}

function SendToClaude({ issue, stage, name }: { issue: Issue; stage: Stage; name: CheckedStage }) {
  const { ResumeSession } = useCommands();
  if (stage.status !== "failed") return null;
  const session = claudeSessionOf(issue);
  const unsent = blockedBy(issue) ?? (session ? undefined : "No session has started Claude.");
  return (
    <Action
      busy={ResumeSession.isInFlight}
      disabled={Boolean(unsent)}
      title={unsent}
      onClick={() =>
        session &&
        ResumeSession({ issueNum: issue.issueNum, sessionNum: session.sessionNum, fixing: name })
      }
    >
      Send to Claude
    </Action>
  );
}

function RunButton({ issue, stage }: { issue: Issue; stage: Stage }) {
  const { RunStage } = useCommands();
  if (stage.status === "running") return null;
  const blocked = blockedBy(issue);
  return (
    <Action
      variant={stage.status === "pending" ? "default" : "outline"}
      busy={RunStage.isInFlight}
      disabled={Boolean(blocked)}
      title={blocked}
      onClick={() => RunStage({ issueNum: issue.issueNum, stage: stage.name })}
    >
      {stage.attempts > 0 ? "Run again" : `Run ${LABELS[stage.name].toLowerCase()}`}
    </Action>
  );
}

function sessionMessage(session: Session): string {
  const open = openClaude(session) !== undefined;
  switch (session.status) {
    case "running":
      if (session.kind !== "rebase") return open ? "Claude is working." : "Starting…";
      if (!session.sessionId) return "Rebasing the branch.";
      return open
        ? "The rebase stopped on conflicts. Claude resolves them and continues the rebase; the session ends when its turn ends with no rebase in progress."
        : "The rebase is still stopped on conflicts. Resume Claude to finish it, or abort the rebase.";
    case "done":
      if (session.kind === "rebase") return "Rebased.";
      return "Claude finished its turn. Resume it to ask for more.";
    case "failed":
      return session.output ?? exitMessage(session);
  }
}

function SessionPanel({ issue, session }: { issue: Issue; session: Session }) {
  const { ResumeSession, AbortRebase } = useCommands();
  const ref = { issueNum: issue.issueNum, sessionNum: session.sessionNum };
  const busy = blockedBy(issue) !== undefined && session.status !== "running";
  const resumable = session.sessionId !== undefined && !openClaude(session) && !busy;
  const abortable = session.kind === "rebase" && session.status === "running" && session.sessionId;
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
              busy={ResumeSession.isInFlight}
              onClick={() => ResumeSession(ref)}
            >
              Resume Claude
            </Action>
          )}
          {abortable && (
            <Action
              variant="outline"
              busy={AbortRebase.isInFlight}
              onClick={() => AbortRebase(ref)}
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

function fixing(stage: Stage): string | undefined {
  return stage.status === "pending" && stage.output
    ? "Failed last time; the agent was sent back. Run it again once its turn ends."
    : undefined;
}

function Failure({ stage }: { stage: Stage }) {
  if (!stage.output || (stage.status !== "failed" && stage.status !== "pending")) return null;
  return <Output output={stage.output} />;
}

function setupMessage(stage: Stage, command: string | undefined): ReactNode {
  switch (stage.status) {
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
  stage: Stage,
  command: string | undefined,
): ReactNode {
  const script = command ?? `pnpm ${name}`;
  switch (stage.status) {
    case "pending":
      return fixing(stage) ?? `Runs ${script} in the worktree when you start it.`;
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

function commitMessage(stage: Stage): ReactNode {
  switch (stage.status) {
    case "pending":
      return (
        fixing(stage) ??
        "Stages the worktree's changes and has a Sonnet Claude commit them, hooks included."
      );
    case "running":
      return "Claude is committing.";
    case "skipped":
      return "Nothing to commit.";
    case "done":
      return (
        <>
          Committed as <code className="font-mono text-xs">{stage.sha?.slice(0, 7)}</code>.
        </>
      );
    case "failed":
      return "The commit failed.";
  }
}

function StagePanel({ issue, stage }: { issue: Issue; stage: Stage }) {
  const repository = useStore((state) => state.repository);
  const { name } = stage;
  const message =
    name === "setup"
      ? setupMessage(stage, repository?.setup)
      : name === "commit"
        ? commitMessage(stage)
        : checkMessage(name, stage, repository?.[name]);
  return (
    <div className="flex flex-col gap-3">
      <Card>
        <p className="m-0 text-muted-foreground">{message}</p>
        <Failure stage={stage} />
        <Actions>
          {name !== "setup" && <SendToClaude issue={issue} stage={stage} name={name} />}
          <Next issue={issue} phase={name} />
          <RunButton issue={issue} stage={stage} />
        </Actions>
      </Card>
      {stage.runId && <Terminal runId={stage.runId} />}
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
  if (!worktree) return <p className="text-muted-foreground">Implement the issue first.</p>;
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

function Review({ issue }: { issue: Issue }) {
  const { PreviewIssue, RunStage } = useCommands();
  const command = useStore((state) => state.repository?.preview);
  const { preview } = issue;
  const blocked = blockedBy(issue);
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
                  busy={RunStage.isInFlight}
                  disabled={Boolean(blocked)}
                  title={blocked}
                  onClick={() => RunStage({ issueNum: issue.issueNum, stage: "commit" })}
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

function RebaseStep({ issue }: { issue: Issue }) {
  const { StartSession } = useCommands();
  const onto = issue.mergeCheck?.onto ?? "the trunk";
  const blocked = blockedBy(issue);
  return (
    <Worktree issue={issue}>
      {() => (
        <Card>
          <p className="m-0 text-muted-foreground">
            {needsRebase(issue)
              ? `The branch conflicts with ${onto}. A rebase session rebases it onto ${onto} and has Claude resolve the conflicts.`
              : `The branch merges into ${onto} without a rebase.`}
          </p>
          <Actions>
            {needsRebase(issue) && (
              <Action
                busy={StartSession.isInFlight}
                onClick={() => StartSession({ issueNum: issue.issueNum, kind: "rebase" })}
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

function mergeMessage(issue: Issue, into: string): ReactNode {
  const { merge, mergeCheck } = issue;
  if (merge?.running) return `Merging into ${into}.`;
  if (merge?.reason) return merge.reason;
  if (merge?.exit) return `The merge exited: ${merge.exit.reason ?? merge.exit.exitCode}.`;
  if (mergeCheck && !mergeCheck.mergeable)
    return `The branch conflicts with ${mergeCheck.onto}. Rebase it to merge.`;
  if (mergeCheck)
    return `The branch merges cleanly into ${mergeCheck.onto} at ${mergeCheck.sha.slice(0, 7)}.`;
  return `Merges the branch into ${into} with git merge. Each commit on ${into} checks the branch still merges.`;
}

function unmergeable(issue: Issue): string | undefined {
  if (issue.status === "merged" || issue.merge?.running) return undefined;
  if (needsRebase(issue)) return "Rebase the branch first.";
  if (!committed(issue)) return "Commit the work first.";
  return undefined;
}

function MergeStep({ issue }: { issue: Issue }) {
  const { MergeIssue } = useCommands();
  const target = useStore((state) => state.repository?.mainBranch ?? "main");
  const { merge } = issue;
  const into = merge?.into ?? target;
  const blocked = stillRunning(issue) ?? unmergeable(issue);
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
            <p className="m-0 text-muted-foreground">{mergeMessage(issue, into)}</p>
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

const NEW_SESSIONS: Partial<Record<SessionKind, string>> = {
  implement: "Implement issue",
  empty: "Empty session",
};

function NewSessionItem({ issueNum, kind }: { issueNum: number; kind: SessionKind }) {
  const { StartSession } = useCommands();
  return (
    <DropdownMenuItem
      disabled={StartSession.isInFlight}
      onClick={() => StartSession({ issueNum, kind })}
    >
      {NEW_SESSIONS[kind]}
    </DropdownMenuItem>
  );
}

function NewSession({ issue }: { issue: Issue }) {
  const blocked = issue.status === "new" ? "Implement the issue first." : blockedBy(issue);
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
        {(Object.keys(NEW_SESSIONS) as SessionKind[]).map((kind) => (
          <NewSessionItem key={kind} issueNum={issue.issueNum} kind={kind} />
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type Pick = { step?: Step; sessionNum?: number };

const DOT_X = 12;
const TEXT = 24;

const STAGE_SHADE: Record<StageStatus, Shade> = {
  pending: "planned",
  running: "active",
  done: "done",
  failed: "failed",
  skipped: "commit",
};

function stepShade(issue: Issue, step: Step): Shade {
  switch (step) {
    case "issue":
      return issue.status === "new" ? "planned" : "done";
    case "review":
      return committed(issue) ? "done" : "planned";
    case "rebase": {
      const session = agentOf(issue);
      return session?.kind === "rebase" ? STAGE_SHADE[session.status] : "planned";
    }
    case "merge":
      if (issue.status === "merged") return "done";
      if (issue.merge?.running) return "active";
      return issue.merge ? "failed" : "planned";
    default: {
      const stage = stageOf(issue, step);
      return stage ? STAGE_SHADE[stage.status] : "planned";
    }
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

function blockedStep(issue: Issue, step: Step): string | undefined {
  if (step === "issue") return undefined;
  if (!issue.worktree) return "Implement the issue first.";
  return step === "merge" ? unmergeable(issue) : undefined;
}

function StepRow({
  issue,
  step,
  picked,
  dim,
  onPick,
}: {
  issue: Issue;
  step: Step;
  picked: Picked;
  dim: boolean;
  onPick: (next: Pick) => void;
}) {
  return (
    <Row
      label={LABELS[step]}
      shade={stepShade(issue, step)}
      current={picked.step === step}
      dim={dim}
      blocked={blockedStep(issue, step)}
      onPick={() => onPick({ step })}
    >
      {step === "review" && issue.worktree && <DiffStat issueNum={issue.issueNum} />}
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
  session: Session;
  active: boolean;
  dim: boolean;
  onPick: (next: Pick) => void;
}) {
  return (
    <Row
      nested
      label={sessionName(issue, session)}
      shade={STAGE_SHADE[session.status]}
      current={active}
      dim={dim}
      onPick={() => onPick({ sessionNum: session.sessionNum })}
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
  const sections = sectionsOf(issue);
  const sessions = sessionsOf(issue);
  const pickedSession = picked.session;
  const reached = pickedSession
    ? sections.indexOf("sessions")
    : sections.findIndex((section) => section === picked.step);
  const reachedSession = pickedSession
    ? sessions.findIndex((session) => session.sessionNum === pickedSession.sessionNum)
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
      <StepRow {...at} step="issue" dim={false} />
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
                key={session.sessionNum}
                issue={issue}
                session={session}
                active={position === reachedSession}
                dim={index > reached || (index === reached && position > reachedSession)}
                onPick={onPick}
              />
            ))}
          </div>
        ) : (
          <StepRow key={section} {...at} step={section} dim={index > reached} />
        ),
      )}
    </nav>
  );
}

const heading = (issue: Issue, picked: Picked) =>
  picked.step ? LABELS[picked.step] : sessionName(issue, picked.session);

export function IssueView({ issueNum }: { issueNum: number }) {
  const issue = useStore((state) => state.issues[issueNum]);
  const step = useStore((state) => state.step);
  const sessionNum = useStore((state) => state.sessionNum);
  const { LoadRepository, LoadDiff, SelectIssue, CloseIssueView } = useCommands();
  const worktree = issue?.worktree;
  const label = issue ? statusLabel(issue) : undefined;
  const seen = useRef({ issueNum, label });
  useEffect(() => {
    LoadRepository();
  }, [LoadRepository, issueNum, worktree]);
  useEffect(() => {
    if (worktree) LoadDiff({ issueNum });
  }, [LoadDiff, issueNum, worktree, issue]);
  const pinned = step !== undefined || sessionNum !== undefined;
  useEffect(() => {
    const before = seen.current;
    seen.current = { issueNum, label };
    const advanced = before.issueNum === issueNum && before.label && label !== before.label;
    if (pinned && label && advanced) SelectIssue({ issueNum });
  }, [SelectIssue, issueNum, label, pinned]);
  if (!issue) return null;
  const session = sessionNum !== undefined ? issue.sessions[sessionNum] : undefined;
  const picked: Picked = step ? { step } : session ? { session } : defaultPick(issue);
  const stage = picked.step && isStage(picked.step) ? stageOf(issue, picked.step) : undefined;
  const editing = picked.step === "issue" && issue.status === "new";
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
          {editing ? null : picked.step === "issue" ? (
            <IssueTitle issue={issue} />
          ) : (
            <h2 className="mt-0 mb-3 flex items-baseline gap-2 text-base font-semibold">
              {heading(issue, picked)}
              {picked.step === "review" && <DiffStat issueNum={issue.issueNum} />}
            </h2>
          )}
          {picked.step === "issue" && <Prompt key={issue.issueNum} issue={issue} />}
          {stage && <StagePanel issue={issue} stage={stage} />}
          {picked.step === "review" && <Review issue={issue} />}
          {picked.step === "rebase" && <RebaseStep issue={issue} />}
          {picked.step === "merge" && <MergeStep issue={issue} />}
          {picked.session && <SessionPanel issue={issue} session={picked.session} />}
        </section>
      </div>
    </article>
  );
}
