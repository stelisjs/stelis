import { LoaderIcon, PlayIcon } from "lucide-react";
import { useEffect, useState } from "react";
import type { Issue } from "../../projections/issues.ts";
import { Button } from "./components/ui/button.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./components/ui/select.tsx";
import { Textarea } from "./components/ui/textarea.tsx";
import { useCommands, useStore } from "./store.ts";

const SAVE_AFTER_MS = 400;

function useDraft(saved: string) {
  const [draft, setDraft] = useState<string>();
  if (draft === saved) {
    setDraft(undefined);
  }
  return [draft ?? saved, setDraft] as const;
}

export function useNewIssue(issue: Issue) {
  const scenarios = useStore((state) => state.scenarios);
  const { WriteIssue } = useCommands();
  const { issueNum } = issue;
  const [title, setTitle] = useDraft(issue.title);
  const [prompt, setPrompt] = useDraft(issue.prompt);
  const [chosen, setScenario] = useState<string>();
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
  return {
    issueNum,
    title,
    setTitle,
    prompt,
    setPrompt,
    scenarios,
    scenario: chosen ?? scenarios[0]?.id,
    setScenario,
    saved,
  };
}

export type NewIssue = ReturnType<typeof useNewIssue>;

export function StartButton({ draft }: { draft: NewIssue }) {
  const { StartIssue } = useCommands();
  const { issueNum, scenario } = draft;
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

export function NewIssuePage({ draft }: { draft: NewIssue }) {
  const { scenarios, scenario } = draft;
  const labels = Object.fromEntries(
    scenarios.map(({ id, name }) => [id, name]),
  );
  const description = scenarios.find(({ id }) => id === scenario)?.description;
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-3">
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
        className="min-h-40 flex-1"
        value={draft.prompt}
        onChange={(event) => draft.setPrompt(event.target.value)}
      />
      <div className="flex items-center gap-3">
        <Select
          items={labels}
          value={scenario ?? null}
          onValueChange={(value: string | null) =>
            draft.setScenario(value ?? undefined)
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
      </div>
    </div>
  );
}
