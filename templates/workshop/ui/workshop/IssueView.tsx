import { cn } from "cn";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleDashedIcon,
  LoaderIcon,
  MinusIcon,
  PencilIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { SessionTerminal } from "stelisjs/react";
import {
  currentStage,
  latestSession,
  nextStage,
  openClaude,
  runningSession,
  sessionName,
  sessionsOf,
  sessionStatus,
  stageOf,
  type Issue,
  type Preview,
  type Session,
  type Stage,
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
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupTextarea,
} from "./components/ui/input-group.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./components/ui/select.tsx";
import { useCommands, useStore } from "./store.ts";
import { exitMessage, STAGE_LABELS, statusLabel, vscodeUrl } from "./view.ts";

const STEPS: Record<Step, string> = {
  issue: "Issue",
  preview: "Preview",
  review: "Review",
  merge: "Merge",
};

type Picked =
  | { step: Step; session?: undefined; stage?: undefined }
  | { step?: undefined; session: Session; stage: Stage };

function pick(session: Session, stage?: StageName): Picked {
  const picked = (stage && stageOf(session, stage)) ?? currentStage(session);
  return { session, stage: picked };
}

function defaultPick(issue: Issue): Picked {
  if (issue.status === "new") return { step: "issue" };
  if (issue.status === "merged" || issue.merge?.running) return { step: "merge" };
  const latest = latestSession(issue);
  if (!latest) return { step: "issue" };
  return sessionStatus(latest) === "done" ? { step: "preview" } : pick(latest);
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
  const [prompt, setPrompt] = useState(issue.prompt);
  const [claude, setClaude] = useState<ClaudeOptions>(last);
  const choose = (change: Partial<ClaudeOptions>) => setClaude({ ...claude, ...change });
  const unsaved = useRef<{ prompt: string; timer: ReturnType<typeof setTimeout> }>(undefined);
  const { issueNum } = issue;
  const save = (written: string) => WriteIssue({ issueNum, prompt: written });
  const cancel = () => {
    if (unsaved.current) clearTimeout(unsaved.current.timer);
    unsaved.current = undefined;
  };
  const change = (next: string) => {
    setPrompt(next);
    cancel();
    unsaved.current = {
      prompt: next,
      timer: setTimeout(() => {
        unsaved.current = undefined;
        save(next);
      }, AUTOSAVE_MS),
    };
  };
  useEffect(
    () => () => {
      if (unsaved.current) save(unsaved.current.prompt);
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
  const ready = Boolean(issue.title.trim() || prompt.trim());
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    cancel();
    ImplementIssue({ issueNum, prompt, claude });
  };
  return (
    <form aria-label="Issue" onSubmit={submit}>
      <InputGroup className="bg-card">
        <InputGroupTextarea
          autoFocus
          aria-label="Description"
          className="min-h-40 p-3"
          value={prompt}
          placeholder="What to build."
          onChange={(event) => change(event.target.value)}
        />
        <InputGroupAddon align="block-end" className="gap-1">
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
          <InputGroupButton
            type="submit"
            size="sm"
            variant="default"
            className="ml-auto"
            disabled={!ready}
          >
            Implement
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </form>
  );
}

function IssueTitle({ issue }: { issue: Issue }) {
  const { WriteIssue } = useCommands();
  const [draft, setDraft] = useState<string>();
  const editable = issue.status === "new";
  const commit = () => {
    if (draft !== undefined && draft !== issue.title)
      WriteIssue({ issueNum: issue.issueNum, title: draft.trim() });
    setDraft(undefined);
  };
  if (draft !== undefined)
    return (
      <input
        autoFocus
        aria-label="Title"
        className="mt-0 mb-3 w-full rounded-md border bg-card px-2 py-1 text-base font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        value={draft}
        placeholder="Title"
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit();
          if (event.key === "Escape") setDraft(undefined);
        }}
      />
    );
  return (
    <div className="group mt-0 mb-3 flex items-center gap-1">
      <h2 className={cn("m-0 text-base font-semibold", !issue.title && "text-muted-foreground")}>
        {issue.title || "Issue"}
      </h2>
      {editable && (
        <Button
          variant="ghost"
          size="icon-xs"
          className="opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
          aria-label="Edit title"
          onClick={() => setDraft(issue.title)}
        >
          <PencilIcon />
        </Button>
      )}
    </div>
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

function blockedBy(issue: Issue): string | undefined {
  if (issue.status === "merged") return "The issue is merged.";
  const running = runningSession(issue);
  return running && `The ${currentStage(running).name} stage is still running.`;
}

interface StageProps {
  issue: Issue;
  session: Session;
  stage: Stage;
}

function Next({ issue, session, stage }: StageProps) {
  const { RunStage } = useCommands();
  const next = currentStage(session).name === stage.name ? nextStage(session) : undefined;
  if (!next) return null;
  const blocked = blockedBy(issue);
  return (
    <Button
      variant={stage.status === "failed" ? "outline" : "default"}
      disabled={Boolean(blocked)}
      title={blocked}
      onClick={() =>
        RunStage({ issueNum: issue.issueNum, sessionNum: session.sessionNum, stage: next })
      }
    >
      Next: {STAGE_LABELS[next]}
    </Button>
  );
}

function SendToClaude({ issue, session, stage, name }: StageProps & { name: CheckedStage }) {
  const { ResumeSession } = useCommands();
  if (stage.status !== "failed") return null;
  const blocked = blockedBy(issue);
  const unsent = stageOf(session, "agent")?.sessionId
    ? blocked
    : (blocked ?? "This session's agent never started Claude.");
  return (
    <Button
      disabled={Boolean(unsent)}
      title={unsent}
      onClick={() =>
        ResumeSession({ issueNum: issue.issueNum, sessionNum: session.sessionNum, fixing: name })
      }
    >
      Send to Claude
    </Button>
  );
}

function RunButton({ issue, session, stage, name }: StageProps & { name: CheckedStage }) {
  const { RunStage } = useCommands();
  if (stage.status === "running") return null;
  const blocked = blockedBy(issue);
  return (
    <Button
      variant={stage.status === "pending" ? "default" : "outline"}
      disabled={Boolean(blocked)}
      title={blocked}
      onClick={() =>
        RunStage({ issueNum: issue.issueNum, sessionNum: session.sessionNum, stage: name })
      }
    >
      {stage.attempts > 0 ? "Run again" : `Run ${STAGE_LABELS[name].toLowerCase()}`}
    </Button>
  );
}

function StageActions(props: StageProps & { name: CheckedStage }) {
  return (
    <Actions>
      <SendToClaude {...props} />
      <Next {...props} />
      <RunButton {...props} />
    </Actions>
  );
}

function agentMessage(session: Session, stage: Stage): string {
  const open = openClaude(stage) !== undefined;
  switch (stage.status) {
    case "pending":
      return "Not started.";
    case "running":
      if (session.kind === "rebase")
        return stage.sessionId
          ? "The rebase stopped on conflicts. Claude resolves them and continues the rebase; the stage ends when its turn ends with no rebase in progress."
          : "Rebasing the branch.";
      return open ? "Claude is working." : "Starting…";
    case "done":
      if (session.kind === "rebase") return "Rebased.";
      return open
        ? "Claude finished its turn and stays open until the issue is merged. Ask for more here, or resume it with a prompt."
        : exitMessage(stage);
    case "failed":
      return stage.output ?? exitMessage(stage);
    case "skipped":
      return "Skipped.";
  }
}

function Agent({ issue, session, stage }: StageProps) {
  const { ResumeSession, AbortRebase } = useCommands();
  const ref = { issueNum: issue.issueNum, sessionNum: session.sessionNum };
  const busy = runningSession(issue) !== undefined && stage.status !== "running";
  const resumable =
    stage.sessionId !== undefined && !openClaude(stage) && !busy && issue.status !== "merged";
  const abortable = session.kind === "rebase" && stage.status === "running" && stage.sessionId;
  const done = stage.status === "done";
  return (
    <div className="flex flex-col gap-3">
      <Card>
        <p className="m-0 text-muted-foreground">{agentMessage(session, stage)}</p>
        <Actions>
          {done && <Next issue={issue} session={session} stage={stage} />}
          {resumable && (
            <Button variant={done ? "outline" : "default"} onClick={() => ResumeSession(ref)}>
              Resume Claude
            </Button>
          )}
          {abortable && (
            <Button variant="outline" onClick={() => AbortRebase(ref)}>
              Abort rebase
            </Button>
          )}
        </Actions>
      </Card>
      {stage.runId && <Terminal runId={stage.runId} />}
    </div>
  );
}

function fixing(stage: Stage): string | undefined {
  return stage.status === "pending" && stage.output
    ? "Failed last time; the agent was sent back. Run it again once its turn ends."
    : undefined;
}

function checkMessage(name: "lint" | "test", stage: Stage, command: string | undefined): ReactNode {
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

function Failure({ stage }: { stage: Stage }) {
  if (!stage.output || (stage.status !== "failed" && stage.status !== "pending")) return null;
  return (
    <>
      <Output output={stage.output} />
      {stage.log && (
        <p className="m-0 mt-2 text-xs text-muted-foreground">
          Full output: <code className="font-mono">{stage.log}</code>
        </p>
      )}
    </>
  );
}

function Check({ name, ...props }: StageProps & { name: "lint" | "test" }) {
  const command = useStore((state) => state.repository?.[name]);
  const { stage } = props;
  return (
    <div className="flex flex-col gap-3">
      <Card>
        <p className="m-0 text-muted-foreground">{checkMessage(name, stage, command)}</p>
        <Failure stage={stage} />
        <StageActions {...props} name={name} />
      </Card>
      {stage.runId && <Terminal runId={stage.runId} />}
    </div>
  );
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

function Commit(props: StageProps) {
  const { stage } = props;
  return (
    <div className="flex flex-col gap-3">
      <Card>
        <p className="m-0 text-muted-foreground">{commitMessage(stage)}</p>
        <Failure stage={stage} />
        <StageActions {...props} name="commit" />
      </Card>
      {stage.runId && <Terminal runId={stage.runId} />}
    </div>
  );
}

function setupMessage(session: Session, stage: Stage, command: string | undefined): ReactNode {
  switch (stage.status) {
    case "pending":
      return "Not started.";
    case "running":
      return command ? `Running ${command}.` : "Setting up the worktree.";
    case "done":
      return "The worktree is set up.";
    case "skipped":
      return session.kind === "rebase"
        ? "Skipped: a rebase session starts from a worktree already set up."
        : "Skipped: project.config.ts sets no setup command.";
    case "failed":
      return "Failed.";
  }
}

function Setup(props: StageProps) {
  const { RunStage } = useCommands();
  const command = useStore((state) => state.repository?.setup);
  const { issue, session, stage } = props;
  const blocked = blockedBy(issue);
  return (
    <div className="flex flex-col gap-3">
      <Card>
        <p className="m-0 text-muted-foreground">{setupMessage(session, stage, command)}</p>
        <Failure stage={stage} />
        <Actions>
          {stage.status === "failed" && (
            <Button
              disabled={Boolean(blocked)}
              title={blocked}
              onClick={() =>
                RunStage({
                  issueNum: issue.issueNum,
                  sessionNum: session.sessionNum,
                  stage: "setup",
                })
              }
            >
              Run again
            </Button>
          )}
          <Next {...props} />
        </Actions>
      </Card>
      {stage.runId && <Terminal runId={stage.runId} />}
    </div>
  );
}

function StagePanel(props: StageProps) {
  const { name } = props.stage;
  switch (name) {
    case "setup":
      return <Setup {...props} />;
    case "agent":
      return <Agent {...props} />;
    case "lint":
    case "test":
      return <Check {...props} name={name} />;
    case "commit":
      return <Commit {...props} />;
  }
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

function PreviewStep({ issue }: { issue: Issue }) {
  const { PreviewIssue } = useCommands();
  const command = useStore((state) => state.repository?.preview);
  const { preview } = issue;
  return (
    <Worktree issue={issue}>
      {() => (
        <div className="flex flex-col gap-3">
          <Card>
            <p className="m-0 mb-3 text-muted-foreground">
              {preview ? (
                previewMessage(preview)
              ) : (
                <>
                  Runs <code className="font-mono text-xs">{command}</code> in the worktree with an
                  empty database. A preview already running is stopped first.
                </>
              )}
            </p>
            <Button onClick={() => PreviewIssue({ issueNum: issue.issueNum })}>
              {preview?.running ? "Restart" : preview ? "Preview again" : "Preview"}
            </Button>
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

function Review({ issue }: { issue: Issue }) {
  return (
    <Worktree issue={issue}>
      {(worktree) => (
        <Card>
          <p className="m-0 mb-3 text-muted-foreground">
            The worktree is at <code className="font-mono text-xs">{worktree}</code>.
          </p>
          <Button render={<a href={vscodeUrl(worktree)} />}>Open in VS Code</Button>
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

function MergeStep({ issue }: { issue: Issue }) {
  const { MergeIssue, StartSession } = useCommands();
  const target = useStore((state) => state.repository?.mainBranch ?? "main");
  const { merge, mergeCheck } = issue;
  const into = merge?.into ?? target;
  const running = runningSession(issue);
  const blocked = running && `${sessionName(issue, running)} is still running.`;
  const conflicts = mergeCheck?.mergeable === false;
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
                <Button
                  variant={conflicts ? "outline" : "default"}
                  onClick={() => MergeIssue({ issueNum: issue.issueNum })}
                  disabled={Boolean(blocked)}
                  title={blocked}
                >
                  {merge ? "Merge again" : "Merge"}
                </Button>
                {conflicts && (
                  <Button
                    onClick={() => StartSession({ issueNum: issue.issueNum, kind: "rebase" })}
                    disabled={Boolean(blocked)}
                    title={blocked}
                  >
                    Rebase
                  </Button>
                )}
              </Actions>
            )}
          </Card>
          {merge?.runId && <Terminal runId={merge.runId} />}
        </div>
      )}
    </Worktree>
  );
}

function StageIcon({ stage }: { stage: Stage }) {
  const className = "size-3.5 shrink-0";
  switch (stage.status) {
    case "pending":
      return <CircleDashedIcon className={cn(className, "text-muted-foreground/50")} />;
    case "running":
      return <LoaderIcon className={cn(className, "animate-spin text-rail")} />;
    case "done":
      return <CheckIcon className={cn(className, "text-done")} />;
    case "failed":
      return <XIcon className={cn(className, "text-destructive")} />;
    case "skipped":
      return <MinusIcon className={cn(className, "text-muted-foreground/50")} />;
  }
}

const NEW_SESSIONS: Partial<Record<SessionKind, string>> = {
  implement: "Implement issue",
  empty: "Empty session",
};

function NewSession({ issue }: { issue: Issue }) {
  const { StartSession } = useCommands();
  const running = runningSession(issue);
  const blocked =
    issue.status === "new"
      ? "Implement the issue first."
      : issue.status === "merged"
        ? "The issue is merged."
        : running
          ? `${sessionName(issue, running)} is still running.`
          : undefined;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="New session"
            disabled={Boolean(blocked)}
            title={blocked}
          />
        }
      >
        <PlusIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {(Object.keys(NEW_SESSIONS) as SessionKind[]).map((kind) => (
          <DropdownMenuItem
            key={kind}
            onClick={() => StartSession({ issueNum: issue.issueNum, kind })}
          >
            {NEW_SESSIONS[kind]}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type Pick = { step?: Step; sessionNum?: number; stage?: StageName };

function StepButton({
  issue,
  step,
  picked,
  onPick,
}: {
  issue: Issue;
  step: Step;
  picked: Picked;
  onPick: (next: Pick) => void;
}) {
  const blocked = step !== "issue" && !issue.worktree ? "Implement the issue first." : undefined;
  return (
    <Button
      variant={picked.step === step ? "secondary" : "ghost"}
      size="sm"
      className="justify-start"
      aria-current={picked.step === step ? "step" : undefined}
      disabled={Boolean(blocked)}
      title={blocked}
      onClick={() => onPick({ step })}
    >
      {STEPS[step]}
    </Button>
  );
}

function SessionItem({
  issue,
  session,
  picked,
  onPick,
}: {
  issue: Issue;
  session: Session;
  picked: Picked;
  onPick: (next: Pick) => void;
}) {
  const current = picked.session?.sessionNum === session.sessionNum;
  const [toggled, setToggled] = useState<boolean>();
  const status = sessionStatus(session);
  const open = toggled ?? (status === "running" || status === "waiting" || current);
  const Chevron = open ? ChevronDownIcon : ChevronRightIcon;
  const label = sessionName(issue, session);
  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-center">
        <Button
          variant="ghost"
          size="icon-sm"
          className="ml-0.5 size-6"
          aria-label={`${open ? "Collapse" : "Expand"} ${label}`}
          aria-expanded={open}
          onClick={() => setToggled(!open)}
        >
          <Chevron />
        </Button>
        <Button
          variant="ghost"
          size="sm"
          className={cn("flex-1 justify-start pl-1", current && "font-semibold")}
          aria-label={label}
          onClick={() => {
            setToggled(true);
            onPick({ sessionNum: session.sessionNum });
          }}
        >
          {label}
        </Button>
      </div>
      {open &&
        session.stages.map((stage) => (
          <StageButton
            key={stage.name}
            label={label}
            session={session}
            stage={stage}
            active={current && picked.stage?.name === stage.name}
            onPick={onPick}
          />
        ))}
    </div>
  );
}

function StageButton({
  label,
  session,
  stage,
  active,
  onPick,
}: {
  label: string;
  session: Session;
  stage: Stage;
  active: boolean;
  onPick: (next: Pick) => void;
}) {
  return (
    <Button
      variant={active ? "secondary" : "ghost"}
      size="sm"
      className="justify-start gap-2 pl-8"
      aria-current={active ? "step" : undefined}
      aria-label={`${label} ${STAGE_LABELS[stage.name]}`}
      onClick={() => onPick({ sessionNum: session.sessionNum, stage: stage.name })}
    >
      <StageIcon stage={stage} />
      {STAGE_LABELS[stage.name]}
    </Button>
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
  return (
    <nav className="sticky top-4 flex w-44 shrink-0 flex-col gap-0.5 self-start" aria-label="Steps">
      <StepButton {...at} step="issue" />
      <div className="flex h-7 items-center justify-between pr-1 pl-2.5 text-[0.8rem] font-medium">
        Sessions
        <NewSession issue={issue} />
      </div>
      {sessionsOf(issue)
        .reverse()
        .map((session) => (
          <SessionItem
            key={session.sessionNum}
            issue={issue}
            session={session}
            picked={picked}
            onPick={onPick}
          />
        ))}
      <StepButton {...at} step="preview" />
      <StepButton {...at} step="review" />
      <StepButton {...at} step="merge" />
    </nav>
  );
}

const heading = (issue: Issue, picked: Picked) =>
  picked.step
    ? STEPS[picked.step]
    : `${sessionName(issue, picked.session)}: ${STAGE_LABELS[picked.stage.name]}`;

export function IssueView({ issueNum }: { issueNum: number }) {
  const issue = useStore((state) => state.issues[issueNum]);
  const step = useStore((state) => state.step);
  const sessionNum = useStore((state) => state.sessionNum);
  const stageName = useStore((state) => state.stage);
  const { LoadRepository, SelectIssue, CloseIssueView } = useCommands();
  const worktree = issue?.worktree;
  const label = issue ? statusLabel(issue) : undefined;
  const seen = useRef({ issueNum, label });
  useEffect(() => {
    LoadRepository();
  }, [LoadRepository, issueNum, worktree]);
  const pinned = step !== undefined || sessionNum !== undefined;
  useEffect(() => {
    const before = seen.current;
    seen.current = { issueNum, label };
    const advanced = before.issueNum === issueNum && before.label && label !== before.label;
    if (pinned && label && advanced) SelectIssue({ issueNum });
  }, [SelectIssue, issueNum, label, pinned]);
  if (!issue) return null;
  const session = sessionNum !== undefined ? issue.sessions[sessionNum] : undefined;
  const picked: Picked = step ? { step } : session ? pick(session, stageName) : defaultPick(issue);
  return (
    <article
      className="relative min-w-0 flex-1 rounded-xl border bg-card px-5 py-4"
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
      <div className="flex gap-5">
        <Nav
          key={issue.issueNum}
          issue={issue}
          picked={picked}
          onPick={(next) => SelectIssue({ issueNum, ...next })}
        />
        <section className="min-w-0 max-w-4xl flex-1" aria-label={heading(issue, picked)}>
          {picked.step === "issue" ? (
            <IssueTitle issue={issue} />
          ) : (
            <h2 className="mt-0 mb-3 text-base font-semibold">{heading(issue, picked)}</h2>
          )}
          {picked.step === "issue" && <Prompt key={issue.issueNum} issue={issue} />}
          {picked.step === "preview" && <PreviewStep issue={issue} />}
          {picked.step === "review" && <Review issue={issue} />}
          {picked.step === "merge" && <MergeStep issue={issue} />}
          {picked.session && (
            <StagePanel issue={issue} session={picked.session} stage={picked.stage} />
          )}
        </section>
      </div>
    </article>
  );
}
