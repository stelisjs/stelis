import { cn } from "cn";
import { PlusIcon } from "lucide-react";
import type { Issue } from "../../projections/issues.ts";
import { TABS } from "../../projections/status.ts";
import { Button } from "./components/ui/button.tsx";
import { Tabs, TabsContent, TabsTrigger } from "./components/ui/tabs.tsx";
import { PanelHeader } from "./PanelHeader.tsx";
import { StatusLabel } from "./StatusLabel.tsx";
import { TagPill } from "./TagPill.tsx";
import { useCommands, useStore } from "./store.ts";

function NewIssueButton() {
  const { NewIssue } = useCommands();
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label="New issue"
      disabled={NewIssue.isInFlight}
      onClick={() => NewIssue()}
    >
      <PlusIcon />
    </Button>
  );
}

function IssueRow({ issue }: { issue: Issue }) {
  const selected = useStore((state) => state.selected);
  const { OpenIssue } = useCommands();
  const { issueNum, title, tags } = issue;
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
          <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-1">
            <span className="min-w-0 truncate font-medium">
              {title || "Untitled"}
            </span>
            {tags.map((tag) => (
              <TagPill key={tag} tag={tag} />
            ))}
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

export function IssueList() {
  const issues = useStore((state) => state.issues);
  const all = Object.values(issues).toSorted((a, b) => b.issueNum - a.issueNum);
  const tabs = TABS.map(({ name, groups }) => ({
    name,
    groups: groups
      .map((group) => ({
        name: group.name,
        issues: all.filter((issue) =>
          (group.statuses as readonly string[]).includes(issue.status),
        ),
      }))
      .filter((group) => group.issues.length > 0),
    titled: groups.length > 1,
  }));
  return (
    <Tabs defaultValue={TABS[0].name} className="min-h-0 flex-1">
      <PanelHeader
        tabs={tabs.map((tab) => (
          <TabsTrigger key={tab.name} value={tab.name}>
            {tab.name}
          </TabsTrigger>
        ))}
      >
        <h1 className="flex-1 text-base leading-7 font-semibold">Issues</h1>
        <NewIssueButton />
      </PanelHeader>
      {tabs.map((tab) => (
        <TabsContent
          key={tab.name}
          value={tab.name}
          className="min-h-0 flex-1 overflow-y-auto p-2"
        >
          {tab.groups.length === 0 && (
            <p className="px-3 py-2 text-muted-foreground">
              No {tab.name.toLowerCase()} issues.
            </p>
          )}
          {tab.groups.map((group) => (
            <section key={group.name} aria-label={group.name} className="mb-3">
              {tab.titled && (
                <h2 className="px-3 py-1 text-xs font-medium text-muted-foreground">
                  {group.name}
                </h2>
              )}
              <ul>
                {group.issues.map((issue) => (
                  <IssueRow key={issue.issueNum} issue={issue} />
                ))}
              </ul>
            </section>
          ))}
        </TabsContent>
      ))}
    </Tabs>
  );
}
