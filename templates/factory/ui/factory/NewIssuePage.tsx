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

function StartButton({
  issueNum,
  scenario,
  disabled,
}: {
  issueNum: number;
  scenario: string | undefined;
  disabled: boolean;
}) {
  const { StartIssue } = useCommands();
  return (
    <Button
      disabled={disabled || scenario === undefined || StartIssue.isInFlight}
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

function useDraft(saved: string) {
  const [draft, setDraft] = useState<string>();
  if (draft === saved) {
    setDraft(undefined);
  }
  return [draft ?? saved, setDraft] as const;
}

export function NewIssuePage({ issue }: { issue: Issue }) {
  const scenarios = useStore((state) => state.scenarios);
  const { WriteIssue } = useCommands();
  const { issueNum } = issue;
  const [title, setTitle] = useDraft(issue.title);
  const [prompt, setPrompt] = useDraft(issue.prompt);
  const [chosen, setChosen] = useState<string>();
  const scenario = chosen ?? scenarios[0]?.id;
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
  const labels = Object.fromEntries(
    scenarios.map(({ id, name }) => [id, name]),
  );
  const description = scenarios.find(({ id }) => id === scenario)?.description;
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4">
      <input
        aria-label="Title"
        placeholder="Title"
        className="w-full rounded-lg border border-input bg-transparent px-2.5 py-2 text-lg font-semibold outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
        value={title}
        onChange={(event) => setTitle(event.target.value)}
      />
      <Textarea
        aria-label="Text"
        placeholder="What should change, and why?"
        className="min-h-64 flex-1"
        value={prompt}
        onChange={(event) => setPrompt(event.target.value)}
      />
      <div className="flex items-center gap-3">
        <Select
          items={labels}
          value={scenario ?? null}
          onValueChange={(value: string | null) =>
            setChosen(value ?? undefined)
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
        <StartButton
          issueNum={issueNum}
          scenario={scenario}
          disabled={!saved || !title.trim()}
        />
      </div>
    </div>
  );
}
