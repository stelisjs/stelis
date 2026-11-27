import { LoaderIcon, PlayIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Plan } from "../../commands/commands.ts";
import type { Issue } from "../../projections/issues.ts";
import { latestStep } from "../../projections/status.ts";
import { Button } from "./components/ui/button.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./components/ui/select.tsx";
import { Textarea } from "./components/ui/textarea.tsx";
import { Markdown } from "./Markdown.tsx";
import { useCommands, useStore } from "./store.ts";

const SAVE_AFTER_MS = 400;

function useDraft(saved: string) {
  const [draft, setDraft] = useState<string>();
  if (draft === saved) {
    setDraft(undefined);
  }
  return [draft ?? saved, setDraft] as const;
}

interface ScenarioChoice {
  scenario: string | undefined;
  onScenarioChange: (scenario: string | undefined) => void;
}

function useNewIssue(issue: Issue) {
  const { WriteIssue } = useCommands();
  const { issueNum } = issue;
  const [title, setTitle] = useDraft(issue.title);
  const [prompt, setPrompt] = useDraft(issue.prompt);
  const saved = title === issue.title && prompt === issue.prompt;
  useEffect(() => {
    if (saved) {
      return;
    }
    const timer = setTimeout(
      () => WriteIssue({ issueNum, title, prompt }),
      SAVE_AFTER_MS,
    );
    return () => clearTimeout(timer);
  }, [saved, issueNum, title, prompt, WriteIssue]);
  return { issueNum, title, setTitle, prompt, setPrompt, saved };
}

type NewIssue = ReturnType<typeof useNewIssue>;

function StartButton({
  draft,
  scenario,
}: {
  draft: NewIssue;
  scenario: string | undefined;
}) {
  const { StartIssue } = useCommands();
  const { issueNum } = draft;
  return (
    <Button
      size="sm"
      disabled={
        !draft.saved ||
        !draft.title.trim() ||
        scenario === undefined ||
        StartIssue.isInFlight
      }
      onClick={() => scenario && StartIssue({ issueNum, scenario })}
    >
      {StartIssue.isInFlight ? (
        <LoaderIcon className="animate-spin" />
      ) : (
        <PlayIcon />
      )}
      Start
    </Button>
  );
}

function NewIssueForm({
  issue,
  scenario,
  onScenarioChange,
}: { issue: Issue } & ScenarioChoice) {
  const draft = useNewIssue(issue);
  const scenarios = useStore((state) => state.scenarios);
  const labels = Object.fromEntries(
    scenarios.map(({ id, name }) => [id, name]),
  );
  const description = scenarios.find(({ id }) => id === scenario)?.description;
  return (
    <>
      <input
        aria-label="Title"
        placeholder="Title"
        className="w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-base font-semibold outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
        value={draft.title}
        onChange={(event) => draft.setTitle(event.target.value)}
      />
      <Textarea
        aria-label="Text"
        placeholder="What should change, and why?"
        className="min-h-40"
        value={draft.prompt}
        onChange={(event) => draft.setPrompt(event.target.value)}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Select
          items={labels}
          value={scenario ?? null}
          onValueChange={(value: string | null) =>
            onScenarioChange(value ?? undefined)
          }
        >
          <SelectTrigger aria-label="Scenario" className="min-w-56">
            <SelectValue placeholder="Scenario" />
          </SelectTrigger>
          <SelectContent align="start" alignItemWithTrigger={false}>
            {scenarios.map(({ id, name }) => (
              <SelectItem key={id} value={id}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">
          {description}
        </p>
        <StartButton draft={draft} scenario={scenario} />
      </div>
    </>
  );
}

function IssueText({ issue }: { issue: Issue }) {
  return (
    <>
      {issue.prompt && <Markdown text={issue.prompt} />}
      {issue.plan && latestStep(issue, Plan.name) === undefined && (
        <section className="grid gap-2">
          <h3 className="font-medium">Plan</h3>
          <Markdown text={issue.plan} />
        </section>
      )}
    </>
  );
}

export function IssueCard({
  issue,
  ...choice
}: { issue: Issue } & ScenarioChoice) {
  const todo = issue.status === "new";
  if (!todo && !issue.prompt && !issue.plan) {
    return null;
  }
  return (
    <section
      aria-label="Issue"
      className="grid grid-cols-1 gap-4 rounded-xl border bg-card px-5 py-4 font-sans text-sm text-foreground shadow-xs"
    >
      {todo ? (
        <NewIssueForm issue={issue} {...choice} />
      ) : (
        <IssueText issue={issue} />
      )}
    </section>
  );
}
