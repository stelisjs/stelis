import { LoaderIcon, PlayIcon } from "lucide-react";
import { useId, type SubmitEvent } from "react";
import { Plan } from "../../commands/commands.ts";
import { Tag } from "../../events/schema.ts";
import { tagsInUse, type Issue } from "../../projections/issues.ts";
import { latestStep } from "../../projections/status.ts";
import { Button } from "../../shared/components/ui/button.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./components/ui/select.tsx";
import { Markdown } from "./Markdown.tsx";
import { useCommands, useStore } from "../../shared/store.ts";
import { TagPill } from "./TagPill.tsx";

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

function TagEditor({ issue }: { issue: Issue }) {
  const { TagIssue } = useCommands();
  const issues = useStore((state) => state.issues);
  const listId = useId();
  const { issueNum, tags } = issue;
  const suggestions = tagsInUse(issues).filter((tag) => !tags.includes(tag));
  const add = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const added = Tag.safeParse(new FormData(form).get("tag"));
    form.reset();
    if (added.success && !tags.includes(added.data)) {
      TagIssue({ issueNum, tags: [...tags, added.data] });
    }
  };
  return (
    <div
      role="group"
      aria-label="Tags"
      className="flex flex-wrap items-center gap-1.5"
    >
      {tags.map((tag) => (
        <TagPill
          key={tag}
          tag={tag}
          onRemove={() =>
            TagIssue({ issueNum, tags: tags.filter((kept) => kept !== tag) })
          }
        />
      ))}
      <form onSubmit={add}>
        <input
          name="tag"
          list={listId}
          aria-label="Add tag"
          placeholder="Add tag"
          autoComplete="off"
          maxLength={Tag.maxLength ?? undefined}
          className="h-5 w-24 rounded-full border border-dashed border-input bg-transparent px-2 text-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring"
        />
        <datalist id={listId}>
          {suggestions.map((tag) => (
            <option key={tag} value={tag} />
          ))}
        </datalist>
      </form>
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
      {issue !== undefined && <TagEditor issue={issue} />}
    </section>
  );
}
