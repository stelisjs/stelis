import { LoaderIcon, PlayIcon } from "lucide-react";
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
import { Markdown } from "./Markdown.tsx";
import { useCommands, useStore } from "./store.ts";

export interface ScenarioChoice {
  scenario: string | undefined;
  onScenarioChange: (scenario: string | undefined) => void;
}

function StartButton({
  issue,
  scenario,
}: {
  issue: Issue | undefined;
  scenario: string | undefined;
}) {
  const { StartIssue } = useCommands();
  return (
    <Button
      size="sm"
      disabled={
        issue === undefined ||
        !issue.title.trim() ||
        scenario === undefined ||
        StartIssue.isInFlight
      }
      onClick={() =>
        issue && scenario && StartIssue({ issueNum: issue.issueNum, scenario })
      }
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

export function StartRow({
  issue,
  scenario,
  onScenarioChange,
}: { issue: Issue | undefined } & ScenarioChoice) {
  const scenarios = useStore((state) => state.scenarios);
  const labels = Object.fromEntries(
    scenarios.map(({ id, name }) => [id, name]),
  );
  const description = scenarios.find(({ id }) => id === scenario)?.description;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-3">
      <Select
        items={labels}
        value={scenario ?? null}
        onValueChange={(value: string | null) =>
          onScenarioChange(value ?? undefined)
        }
      >
        <SelectTrigger aria-label="Scenario" className="min-w-56 bg-card">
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
      <StartButton issue={issue} scenario={scenario} />
    </div>
  );
}

export function IssueCard({ issue }: { issue: Issue | undefined }) {
  const written = issue !== undefined && (issue.title || issue.prompt);
  return (
    <section
      aria-label="Issue"
      className="grid grid-cols-1 gap-4 rounded-xl border bg-card px-5 py-4 font-sans text-sm text-foreground shadow-xs"
    >
      {written ? (
        <>
          {issue.title && (
            <h3 className="text-base font-semibold">{issue.title}</h3>
          )}
          {issue.prompt && <Markdown text={issue.prompt} />}
          {issue.plan && latestStep(issue, Plan.name) === undefined && (
            <section className="grid gap-2">
              <h3 className="font-medium">Plan</h3>
              <Markdown text={issue.plan} />
            </section>
          )}
        </>
      ) : (
        <p className="text-muted-foreground">Describe the issue in the chat.</p>
      )}
    </section>
  );
}
