import { cn } from "cn";
import { PlusIcon } from "lucide-react";
import { Button } from "./components/ui/button.tsx";
import { Graph, useGraph } from "./Graph.tsx";
import { branchFrom, LIST, rowHeight } from "./graph.ts";
import { useCommands } from "./store.ts";
import { moreCommits } from "./view.ts";

export function Timeline({ selected }: { selected?: number }) {
  const { NewIssue } = useCommands();
  const { rows, lanes, open } = useGraph();
  const sidebar = selected !== undefined;
  return (
    <div
      className={cn(
        sidebar
          ? "no-scrollbar sticky top-4 max-h-[calc(100vh-6rem)] w-80 shrink-0 self-start overflow-y-auto"
          : "max-w-5xl flex-1",
      )}
    >
      <div className="mb-3">
        <Button onClick={() => NewIssue({})}>New issue</Button>
      </div>
      <section
        className="relative overflow-hidden rounded-xl border bg-card"
        aria-label="Issues and commits"
      >
        <Graph
          className="absolute top-0 left-2"
          rows={rows}
          lanes={lanes}
          metrics={LIST}
          selected={selected}
          onSelect={open}
        />
        <ol style={{ paddingLeft: lanes * LIST.lane + 8 }}>
          {rows.map((row, at) => {
            const { issue } = row;
            const commit = row.kind === "commit" ? row.commit : undefined;
            const from = branchFrom(row);
            const current = issue !== undefined && issue.issueNum === selected;
            return (
              <li
                key={row.key}
                className={cn(
                  "group flex cursor-pointer items-center gap-3 border-muted py-0 pr-2 pl-3 hover:bg-muted/60",
                  row.kind !== "commits" && rows[at + 1]?.kind !== "commits" && "border-b",
                  !issue && "text-muted-foreground",
                  current && "bg-muted",
                )}
                style={{ height: rowHeight(LIST, row) }}
                aria-current={current ? "true" : undefined}
                onClick={() => open(row)}
              >
                {issue ? (
                  <strong className="truncate font-medium">{issue.title || "New issue"}</strong>
                ) : row.kind === "commits" ? (
                  <span className="flex flex-1 items-center gap-3 text-xs text-muted-foreground/60">
                    <span className="h-px flex-1 bg-muted" />
                    {moreCommits(row.commits.length)}
                    <span className="h-px flex-1 bg-muted" />
                  </span>
                ) : (
                  <span className="truncate">{commit?.subject}</span>
                )}
                {from && (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    className="ml-auto shrink-0 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                    aria-label="New sub-issue"
                    onClick={(event) => {
                      event.stopPropagation();
                      NewIssue(from);
                    }}
                  >
                    <PlusIcon />
                  </Button>
                )}
              </li>
            );
          })}
        </ol>
      </section>
    </div>
  );
}
