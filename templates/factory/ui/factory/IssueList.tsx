import { cn } from "cn";
import { LoaderIcon, PlusIcon } from "lucide-react";
import type { Issue } from "../../projections/issues.ts";
import { GROUPS } from "../../projections/status.ts";
import { Button } from "./components/ui/button.tsx";
import { StatusLabel } from "./StatusLabel.tsx";
import { useCommands, useStore } from "./store.ts";

function NewIssueButton({ onClick }: { onClick: () => void }) {
  const { NewIssue } = useCommands();
  return (
    <div className="flex flex-col items-end">
      <Button variant="ghost" size="sm" onClick={onClick}>
        <PlusIcon />
        New issue
      </Button>
      <button
        type="button"
        className="flex items-center gap-1 px-2.5 text-xs text-muted-foreground underline-offset-2 hover:underline disabled:pointer-events-none"
        disabled={NewIssue.isInFlight}
        onClick={() => NewIssue()}
      >
        {NewIssue.isInFlight && <LoaderIcon className="size-3 animate-spin" />}
        write it yourself
      </button>
    </div>
  );
}

function IssueRow({ issue }: { issue: Issue }) {
  const selected = useStore((state) => state.selected);
  const { OpenIssue } = useCommands();
  const { issueNum, title } = issue;
  return (
    <li className="border-b py-1 last:border-b-0">
      <button
        type="button"
        aria-current={selected === issueNum ? "page" : undefined}
        className={cn(
          "flex w-full flex-col gap-1 rounded-lg border px-3 py-2 text-left",
          selected === issueNum
            ? "border-selected bg-selected/10"
            : "border-transparent hover:bg-muted",
        )}
        onClick={() => OpenIssue({ issueNum })}
      >
        <span className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate font-medium">
            {title || "Untitled"}
          </span>
          <span className="text-xs text-muted-foreground tabular-nums">
            #{issueNum}
          </span>
        </span>
        <StatusLabel issue={issue} />
      </button>
    </li>
  );
}

export function IssueList({ onNewIssue }: { onNewIssue: () => void }) {
  const issues = useStore((state) => state.issues);
  const all = Object.values(issues).toSorted((a, b) => b.issueNum - a.issueNum);
  const groups = GROUPS.map(({ name, statuses }) => ({
    name,
    issues: all.filter((issue) =>
      (statuses as readonly string[]).includes(issue.status),
    ),
  })).filter((group) => group.issues.length > 0);
  return (
    <>
      <div className="flex items-start justify-between py-2.5 pr-2 pl-5">
        <h1 className="text-base leading-7 font-semibold">Issues</h1>
        <NewIssueButton onClick={onNewIssue} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {groups.length === 0 && (
          <p className="px-3 py-2 text-muted-foreground">No issues yet.</p>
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
