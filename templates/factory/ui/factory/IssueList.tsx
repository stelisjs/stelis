import { cn } from "cn";
import { LoaderIcon, PlusIcon } from "lucide-react";
import type { Issue } from "../../projections/issues.ts";
import { GROUPS, statusOf, statusText } from "../../projections/status.ts";
import { Button } from "./components/ui/button.tsx";
import { useCommands, useStore } from "./store.ts";

function NewIssueButton() {
  const { NewIssue } = useCommands();
  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={NewIssue.isInFlight}
      onClick={() => NewIssue()}
    >
      {NewIssue.isInFlight ? (
        <LoaderIcon className="animate-spin" />
      ) : (
        <PlusIcon />
      )}
      New issue
    </Button>
  );
}

function IssueRow({ issue }: { issue: Issue }) {
  const selected = useStore((state) => state.selected);
  const { OpenIssue } = useCommands();
  const { issueNum, title } = issue;
  return (
    <li>
      <button
        type="button"
        aria-current={selected === issueNum ? "page" : undefined}
        className={cn(
          "flex w-full items-baseline gap-2 rounded-lg px-3 py-2 text-left hover:bg-muted",
          selected === issueNum && "bg-muted",
        )}
        onClick={() => OpenIssue({ issueNum })}
      >
        <span className="text-muted-foreground tabular-nums">#{issueNum}</span>
        <span className="min-w-0 flex-1 truncate">{title || "Untitled"}</span>
        <span className="shrink-0 text-xs text-muted-foreground">
          {statusText(issue)}
        </span>
      </button>
    </li>
  );
}

export function IssueList() {
  const issues = useStore((state) => state.issues);
  const all = Object.values(issues).toSorted((a, b) => b.issueNum - a.issueNum);
  const groups = GROUPS.map(({ name, statuses }) => ({
    name,
    issues: all.filter((issue) =>
      (statuses as readonly string[]).includes(statusOf(issue)),
    ),
  })).filter((group) => group.issues.length > 0);
  return (
    <>
      <div className="flex items-center justify-between border-b py-2 pr-2 pl-4">
        <h1 className="font-semibold">Issues</h1>
        <NewIssueButton />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {groups.length === 0 && (
          <p className="p-3 text-muted-foreground">No issues yet.</p>
        )}
        {groups.map((group) => (
          <section key={group.name} aria-label={group.name} className="mb-3">
            <h2 className="px-3 py-1 text-xs font-medium text-muted-foreground">
              {group.name}
            </h2>
            <ul>
              {group.issues.map((issue) => (
                <IssueRow key={issue.issueNum} issue={issue} />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
