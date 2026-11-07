import { ArrowUpIcon } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { SessionTerminal } from "stelisjs/react";
import {
  mergesInto,
  openClaude,
  subIssuesOf,
  type Exit,
  type Merge,
  type Preview,
  type Rebase,
  type Issue,
} from "../../events/projection.ts";
import type { ClaudeOptions, Effort, Model, PermissionMode, Step } from "../../events/schema.ts";
import { Badge } from "./components/ui/badge.tsx";
import { Button } from "./components/ui/button.tsx";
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
import { Graph, useGraph } from "./Graph.tsx";
import { STRIP } from "./graph.ts";
import { useCommands, useStore } from "./store.ts";
import { deleteWarning, statusLabel, tone, vscodeUrl } from "./view.ts";

const STEPS: Record<Step, string> = {
  issue: "Issue",
  implement: "Implement",
  preview: "Preview",
  review: "Review",
  commit: "Commit",
  rebase: "Rebase",
  resolve: "Resolve conflict",
  merge: "Merge",
};

const SUBSTEPS = new Set<Step>(["resolve"]);

function defaultStep(issue: Issue): Step {
  switch (issue.status) {
    case "new":
      return "issue";
    case "implementing":
      return "implement";
    case "committing":
      return "commit";
    case "implemented":
      if (issue.merge) return "merge";
      if (issue.commit) return "commit";
      if (issue.rebase) return "rebase";
      return issue.finished ? "preview" : "implement";
    case "rebasing":
      return "rebase";
    case "resolving":
      return "resolve";
    case "merging":
    case "merged":
      return "merge";
  }
}

const STATUS: Record<ReturnType<typeof tone>, string> = {
  planned: "",
  active: "bg-rail/10 text-rail",
  done: "bg-done/10 text-done",
  merged: "",
  failed: "bg-destructive/10 text-destructive",
};

export function StatusBadge({ issue }: { issue: Issue }) {
  return (
    <>
      {issue.status !== "merged" && (
        <Badge
          variant={issue.status === "new" ? "outline" : "secondary"}
          className={STATUS[tone(issue)]}
        >
          {statusLabel(issue)}
        </Badge>
      )}
      {issue.preview?.running && (
        <Badge variant="secondary" className={STATUS.active}>
          previewing
        </Badge>
      )}
    </>
  );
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
  const save = (text: string) => WriteIssue({ issueNum, prompt: text });
  const cancel = () => {
    if (unsaved.current) clearTimeout(unsaved.current.timer);
    unsaved.current = undefined;
  };
  const change = (text: string) => {
    setPrompt(text);
    cancel();
    unsaved.current = {
      prompt: text,
      timer: setTimeout(() => {
        unsaved.current = undefined;
        save(text);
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
    return (
      <pre className="m-0 rounded-lg border bg-card px-3 py-2.5 font-sans text-sm whitespace-pre-wrap">
        {issue.prompt}
      </pre>
    );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!prompt.trim()) return;
    cancel();
    ImplementIssue({ issueNum, prompt, claude });
  };
  return (
    <form aria-label="Issue" onSubmit={submit}>
      <InputGroup className="bg-card">
        <InputGroupTextarea
          autoFocus
          className="min-h-40 p-3"
          value={prompt}
          placeholder="What to build."
          onChange={(event) => change(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) submit(event);
          }}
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
          <span className="ml-auto text-xs font-normal">Shift+Enter for a new line.</span>
          <InputGroupButton
            type="submit"
            size="icon-sm"
            variant="default"
            className="rounded-full"
            disabled={!prompt.trim()}
            aria-label="Implement"
          >
            <ArrowUpIcon />
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </form>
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

const exitMessage = (exit: Exit) =>
  exit.finished ? "Claude finished." : `Claude exited: ${exit.reason ?? exit.exitCode}.`;

function Exited({ issue, exit }: { issue: Issue; exit: Exit }) {
  const { ReopenImplementation, PreviewIssue } = useCommands();
  const reopen = (newSession: boolean) =>
    ReopenImplementation({ issueNum: issue.issueNum, newSession });
  return (
    <Card>
      <p className="m-0 mb-3 text-muted-foreground">
        {issue.finished ? "Claude finished." : exitMessage(exit)}
      </p>
      <div className="flex gap-2">
        <Button onClick={() => PreviewIssue({ issueNum: issue.issueNum })}>Preview</Button>
        <Button variant="outline" onClick={() => reopen(false)}>
          Reopen Claude
        </Button>
        <Button variant="outline" onClick={() => reopen(true)}>
          New session
        </Button>
      </div>
    </Card>
  );
}

function Implementation({ issue }: { issue: Issue }) {
  if (issue.status === "new") return <p className="text-muted-foreground">Not started.</p>;
  if (!issue.runId) return <p className="text-muted-foreground">Starting…</p>;
  if (issue.status === "implemented" && issue.exit)
    return <Exited issue={issue} exit={issue.exit} />;
  return (
    <div className="flex flex-col gap-3">
      {issue.status === "implemented" && openClaude(issue) && (
        <p className="m-0 text-muted-foreground">
          Claude finished its turn and stays open until the issue is merged. Ask for more here, or
          move on to Preview.
        </p>
      )}
      <Terminal runId={issue.runId} />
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

function Preview({ issue }: { issue: Issue }) {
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

const useMergeTarget = (issue: Issue) =>
  useStore((state) => mergesInto(state, issue)?.branch ?? state.repository?.mainBranch ?? "main");

function RebaseOutcome({ rebase }: { rebase: Rebase }) {
  if (rebase.sha)
    return (
      <>
        Rebased onto {rebase.onto}; the branch is at{" "}
        <code className="font-mono text-xs">{rebase.sha.slice(0, 7)}</code>.
      </>
    );
  if (rebase.reason) return <>{rebase.reason}</>;
  if (rebase.exit) return <>The rebase exited: {rebase.exit.reason ?? rebase.exit.exitCode}.</>;
  return null;
}

function Rebase({ issue }: { issue: Issue }) {
  const { RebaseIssue } = useCommands();
  const onto = useMergeTarget(issue);
  const { rebase } = issue;
  const terminal = rebase?.runId ? (
    <Terminal runId={rebase.runId} />
  ) : (
    <p className="text-muted-foreground">Starting…</p>
  );
  switch (issue.status) {
    case "new":
    case "implementing":
      return <p className="text-muted-foreground">Implement the issue first.</p>;
    case "rebasing":
      return terminal;
    case "resolving":
      return (
        <div className="flex flex-col gap-3">
          <Card>
            <p className="m-0 text-muted-foreground">
              The rebase stopped on conflicts. Claude resolves them in Resolve conflict.
            </p>
          </Card>
          {terminal}
        </div>
      );
    case "implemented":
      return (
        <div className="flex flex-col gap-3">
          <Card>
            <p className="m-0 mb-3 text-muted-foreground">
              {rebase ? (
                <RebaseOutcome rebase={rebase} />
              ) : (
                <>
                  Fetches, then rebases the branch onto {onto}, or onto its upstream when that is
                  ahead. Conflicts go to Claude in Resolve conflict.
                </>
              )}
            </p>
            <Button onClick={() => RebaseIssue({ issueNum: issue.issueNum })}>
              {rebase ? "Rebase again" : "Rebase"}
            </Button>
          </Card>
          {rebase?.runId && terminal}
        </div>
      );
    case "committing":
      return <p className="text-muted-foreground">The issue is being committed.</p>;
    case "merging":
      return <p className="text-muted-foreground">The issue is being merged.</p>;
    case "merged":
      return <p className="text-muted-foreground">The issue is merged.</p>;
  }
}

function Resolve({ issue }: { issue: Issue }) {
  const { ResolveConflict, AbortRebase } = useCommands();
  const { rebase } = issue;
  const resolver = rebase?.resolver;
  if (!rebase || !resolver)
    return <p className="text-muted-foreground">The rebase has no conflicts.</p>;
  const terminal = resolver.runId ? (
    <Terminal runId={resolver.runId} />
  ) : (
    <p className="text-muted-foreground">Starting…</p>
  );
  if (issue.status !== "resolving")
    return (
      <div className="flex flex-col gap-3">
        <Card>
          <p className="m-0 text-muted-foreground">
            <RebaseOutcome rebase={rebase} />
          </p>
        </Card>
        {resolver.runId && terminal}
      </div>
    );
  const { issueNum } = issue;
  return (
    <div className="flex flex-col gap-3">
      <Card>
        <p className="m-0 mb-3 text-muted-foreground">
          {resolver.exit
            ? `${exitMessage(resolver.exit)} The rebase is still in progress.`
            : "Claude resolves the conflicts and continues the rebase. The rebase completes when its turn ends with no rebase in progress."}
        </p>
        <div className="flex gap-2">
          {resolver.exit && (
            <Button onClick={() => ResolveConflict({ issueNum })}>Resolve again</Button>
          )}
          <Button variant="outline" onClick={() => AbortRebase({ issueNum })}>
            Abort rebase
          </Button>
        </div>
      </Card>
      {terminal}
    </div>
  );
}

function commitMessage({ status, commit }: Issue): ReactNode {
  if (!commit)
    return "Stages the worktree's changes and has a Sonnet Claude commit them, hooks included.";
  if (commit.rejected)
    return status === "implementing"
      ? "The commit failed. Claude is fixing what it reported in Implement; the commit runs again when its turn ends."
      : "The commit failed.";
  if (commit.sha)
    return (
      <>
        Committed as <code className="font-mono text-xs">{commit.sha.slice(0, 7)}</code>.
      </>
    );
  if (commit.exit) return exitMessage(commit.exit);
  return "Claude is committing.";
}

function Commit({ issue }: { issue: Issue }) {
  const { CommitIssue } = useCommands();
  const { commit } = issue;
  if (issue.status === "new") return <p className="text-muted-foreground">Not started.</p>;
  const terminal = commit?.runId ? (
    <Terminal runId={commit.runId} />
  ) : (
    <p className="text-muted-foreground">Starting…</p>
  );
  if (issue.status === "committing") return terminal;
  if (issue.status === "merging")
    return <p className="text-muted-foreground">The issue is being merged.</p>;
  const committable = issue.status === "implemented";
  return (
    <div className="flex flex-col gap-3">
      <Card>
        <p className={`m-0 text-muted-foreground ${committable ? "mb-3" : ""}`}>
          {commitMessage(issue)}
        </p>
        {committable && (
          <Button onClick={() => CommitIssue({ issueNum: issue.issueNum })}>Commit</Button>
        )}
      </Card>
      {commit?.runId && terminal}
    </div>
  );
}

function mergeMessage(merge: Merge | undefined, into: string): string {
  if (merge?.reason) return merge.reason;
  if (merge?.exit) return `The merge exited: ${merge.exit.reason ?? merge.exit.exitCode}.`;
  return `Merges the branch into ${into} with git merge.`;
}

function Merge({ issue }: { issue: Issue }) {
  const { MergeIssue } = useCommands();
  const target = useMergeTarget(issue);
  const { merge } = issue;
  const into = merge?.into ?? target;
  const terminal = merge?.runId ? (
    <Terminal runId={merge.runId} />
  ) : (
    <p className="text-muted-foreground">Starting…</p>
  );
  switch (issue.status) {
    case "new":
    case "implementing":
      return <p className="text-muted-foreground">Implement the issue first.</p>;
    case "committing":
      return <p className="text-muted-foreground">The issue is being committed.</p>;
    case "rebasing":
    case "resolving":
      return <p className="text-muted-foreground">Finish the rebase first.</p>;
    case "merging":
      return terminal;
    case "implemented":
      return (
        <div className="flex flex-col gap-3">
          <Card>
            <p className="m-0 mb-3 text-muted-foreground">{mergeMessage(merge, into)}</p>
            <Button onClick={() => MergeIssue({ issueNum: issue.issueNum })}>
              {merge ? "Merge again" : "Merge"}
            </Button>
          </Card>
          {merge?.runId && terminal}
        </div>
      );
    case "merged":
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
          {merge?.runId && terminal}
        </div>
      );
  }
}

function Delete({ issue }: { issue: Issue }) {
  const { DeleteIssue } = useCommands();
  const [confirming, setConfirming] = useState(false);
  const subIssues = useStore((state) => subIssuesOf(state, issue.issueNum).length > 0);
  const blocked = subIssues
    ? "Delete the sub-issues first."
    : tone(issue) === "active"
      ? "Stop the running terminal before deleting the issue."
      : undefined;
  if (!confirming)
    return (
      <Button
        variant="ghost"
        size="sm"
        className="ml-auto"
        disabled={Boolean(blocked)}
        title={blocked}
        onClick={() => setConfirming(true)}
      >
        Delete
      </Button>
    );
  return (
    <span className="ml-auto flex items-center gap-2 text-sm text-muted-foreground">
      {deleteWarning(issue)}
      <Button
        variant="destructive"
        size="sm"
        onClick={() => DeleteIssue({ issueNum: issue.issueNum })}
      >
        Delete
      </Button>
      <Button variant="ghost" size="sm" onClick={() => setConfirming(false)}>
        Cancel
      </Button>
    </span>
  );
}

function Parent({ issueNum }: { issueNum: number }) {
  const parent = useStore((state) => state.issues[issueNum]);
  const { SelectIssue } = useCommands();
  if (!parent) return null;
  return (
    <Button
      variant="ghost"
      size="sm"
      className="text-muted-foreground"
      onClick={() => SelectIssue({ issueNum })}
    >
      Sub-issue of {parent.title || "New issue"}
    </Button>
  );
}

function Strip({ selected }: { selected: number }) {
  const { rows, lanes, open } = useGraph();
  return (
    <aside
      className="no-scrollbar sticky top-4 max-h-[calc(100vh-6rem)] shrink-0 self-start overflow-y-auto p-1"
      aria-label="Issues and commits"
    >
      <Graph rows={rows} lanes={lanes} metrics={STRIP} selected={selected} onSelect={open} />
    </aside>
  );
}

function Steps({
  issue,
  step,
  onSelect,
}: {
  issue: Issue;
  step: Step;
  onSelect: (step: Step) => void;
}) {
  const shown = (Object.keys(STEPS) as Step[]).filter(
    (candidate) => candidate !== "resolve" || issue.rebase?.resolver,
  );
  return (
    <nav className="sticky top-4 flex w-36 shrink-0 flex-col gap-0.5 self-start" aria-label="Steps">
      {shown.map((candidate) => (
        <Button
          key={candidate}
          variant={candidate === step ? "secondary" : "ghost"}
          size="sm"
          className={SUBSTEPS.has(candidate) ? "justify-start pl-6" : "justify-start"}
          aria-current={candidate === step ? "step" : undefined}
          onClick={() => onSelect(candidate)}
        >
          {STEPS[candidate]}
        </Button>
      ))}
    </nav>
  );
}

export function IssueView({ issueNum }: { issueNum: number }) {
  const issue = useStore((state) => state.issues[issueNum]);
  const pinned = useStore((state) => state.step);
  const { CloseIssueView, LoadRepository, SelectIssue } = useCommands();
  const worktree = issue?.worktree;
  const status = issue?.status;
  const seen = useRef({ issueNum, status });
  useEffect(() => {
    LoadRepository();
  }, [LoadRepository, issueNum, worktree]);
  useEffect(() => {
    const before = seen.current;
    seen.current = { issueNum, status };
    const advanced = before.issueNum === issueNum && before.status && status !== before.status;
    if (pinned && status && advanced) SelectIssue({ issueNum });
  }, [SelectIssue, issueNum, status, pinned]);
  if (!issue) return null;
  const step = pinned ?? defaultStep(issue);
  return (
    <main className="px-6 py-4">
      <header className="mb-4 flex items-center gap-3">
        <Button variant="outline" size="sm" onClick={CloseIssueView}>
          ← Issues
        </Button>
        <strong className="font-medium">{issue.title || "New issue"}</strong>
        <StatusBadge issue={issue} />
        {issue.parent && <Parent issueNum={issue.parent} />}
        <Delete key={issue.issueNum} issue={issue} />
      </header>
      <div className="flex gap-5">
        <Strip selected={issueNum} />
        <Steps
          issue={issue}
          step={step}
          onSelect={(next) => SelectIssue({ issueNum, step: next })}
        />
        <section className="min-w-0 max-w-4xl flex-1" aria-label={STEPS[step]}>
          <h2 className="mt-0 mb-3 text-base font-semibold">{STEPS[step]}</h2>
          {step === "issue" && <Prompt key={issue.issueNum} issue={issue} />}
          {step === "implement" && <Implementation issue={issue} />}
          {step === "preview" && <Preview issue={issue} />}
          {step === "review" && <Review issue={issue} />}
          {step === "rebase" && <Rebase issue={issue} />}
          {step === "resolve" && <Resolve issue={issue} />}
          {step === "commit" && <Commit issue={issue} />}
          {step === "merge" && <Merge issue={issue} />}
        </section>
      </div>
    </main>
  );
}
