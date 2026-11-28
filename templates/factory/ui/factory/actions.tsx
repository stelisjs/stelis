import {
  CheckIcon,
  CodeIcon,
  LoaderIcon,
  PlayIcon,
  Trash2Icon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { Implement, Plan, Review, Simplify } from "../../commands/commands.ts";
import type { StageName } from "../../events/schema.ts";
import type { Issue } from "../../projections/issues.ts";
import { labelOf, latestStep } from "../../projections/status.ts";
import { Button } from "../../shared/components/ui/button.tsx";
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./components/ui/select.tsx";
import { Textarea } from "./components/ui/textarea.tsx";
import { useCommands } from "../../shared/store.ts";
import { timeOf } from "../../shared/view.ts";

const SESSION_STAGES: StageName[] = [
  Plan.name,
  Implement.name,
  Simplify.name,
  Review.name,
];

const NEW_SESSION = "new";

function sessionsOf(issue: Issue): Record<string, string> {
  const sessions: Record<string, string> = { [NEW_SESSION]: "New session" };
  for (const { sessionId, stage, startedAt } of issue.steps) {
    if (sessionId !== undefined) {
      sessions[sessionId] ??= `${labelOf(stage)} · ${timeOf(startedAt)}`;
    }
  }
  return sessions;
}

export function RunStage({
  issue,
  initial,
  onRun,
}: {
  issue: Issue;
  initial?: { stage?: StageName; session?: string };
  onRun?: () => void;
}) {
  const { issueNum, stages } = issue;
  const failed = issue.steps.findLast(({ status }) => status === "failed");
  const [stage, setStage] = useState(
    initial?.stage ?? failed?.stage ?? stages[0]!,
  );
  const [session, setSession] = useState(initial?.session ?? NEW_SESSION);
  const [prompt, setPrompt] = useState("");
  const run = useCommands()[stage];
  const inSession = SESSION_STAGES.includes(stage);
  const sessions = sessionsOf(issue);
  const submit = () => {
    run(
      inSession
        ? {
            issueNum,
            prompt: prompt.trim() || undefined,
            session: session === NEW_SESSION ? undefined : session,
          }
        : { issueNum },
    );
    onRun?.();
  };
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Select
          items={Object.fromEntries(
            stages.map((name) => [name, labelOf(name)]),
          )}
          value={stage}
          onValueChange={(value: StageName | null) => value && setStage(value)}
        >
          <SelectTrigger aria-label="Stage" className="min-w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="start" alignItemWithTrigger={false}>
            {stages.map((name) => (
              <SelectItem key={name} value={name}>
                {labelOf(name)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {inSession && (
          <Select
            items={sessions}
            value={session}
            onValueChange={(value: string | null) => value && setSession(value)}
          >
            <SelectTrigger aria-label="Session" className="min-w-48">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="start" alignItemWithTrigger={false}>
              {Object.entries(sessions).map(([id, label]) => (
                <SelectItem key={id} value={id}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Button
          variant="outline"
          size="sm"
          disabled={run.isInFlight}
          onClick={submit}
        >
          {run.isInFlight ? (
            <LoaderIcon className="animate-spin" />
          ) : (
            <PlayIcon />
          )}
          Run
        </Button>
      </div>
      {inSession && (
        <Textarea
          aria-label="Prompt"
          placeholder={`Sent in place of the ${labelOf(stage)} prompt`}
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
        />
      )}
    </div>
  );
}

export function ApproveButton({ issueNum }: { issueNum: number }) {
  const { Merge } = useCommands();
  return (
    <Button
      size="sm"
      disabled={Merge.isInFlight}
      onClick={() => Merge({ issueNum })}
    >
      <CheckIcon />
      Approve
    </Button>
  );
}

export function OpenInVsCodeButton({ issueNum }: { issueNum: number }) {
  const { OpenInVsCode } = useCommands();
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={OpenInVsCode.isInFlight}
      onClick={() => OpenInVsCode({ issueNum })}
    >
      <CodeIcon />
      Open in VS Code
    </Button>
  );
}

function RunStageDialog({
  issue,
  label,
  title,
  description,
  initial,
}: {
  issue: Issue;
  label: ReactNode;
  title: string;
  description: string;
  initial?: { stage?: StageName; session?: string };
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" size="sm" />}>
        {label}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <RunStage
          issue={issue}
          initial={initial}
          onRun={() => setOpen(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

export function RunStageButton({ issue }: { issue: Issue }) {
  return (
    <RunStageDialog
      issue={issue}
      label={
        <>
          <PlayIcon />
          Run stage
        </>
      }
      title="Run a stage"
      description="Pick the stage and the session that run. The scenario continues from that stage."
    />
  );
}

export function RejectButton({ issue }: { issue: Issue }) {
  const implemented = latestStep(issue, Implement.name);
  return (
    <RunStageDialog
      issue={issue}
      label="Reject"
      title="Reject the changes"
      description="Pick the stage and the session that get your answer. The scenario continues from that stage."
      initial={
        implemented && {
          stage: implemented.stage,
          session: implemented.sessionId,
        }
      }
    />
  );
}

export function DeleteButton({ issueNum }: { issueNum: number }) {
  const { DeleteIssue } = useCommands();
  return (
    <Dialog>
      <DialogTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Delete"
            disabled={DeleteIssue.isInFlight}
          />
        }
      >
        <Trash2Icon />
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete issue #{issueNum}?</DialogTitle>
          <DialogDescription>
            Its worktree and its branch are deleted with it.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose
            render={<Button type="button" variant="outline" size="sm" />}
          >
            Cancel
          </DialogClose>
          <DialogClose
            render={<Button variant="destructive" size="sm" />}
            onClick={() => DeleteIssue({ issueNum })}
          >
            Delete
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
