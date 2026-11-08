import { cn } from "cn";
import { Trash2Icon } from "lucide-react";
import { Graph, useGraph } from "./Graph.tsx";
import { LIST, rowHeight } from "./graph.ts";
import { Button } from "./components/ui/button.tsx";
import { useCommands } from "./store.ts";
import { moreCommits } from "./view.ts";

export function Timeline({ selected }: { selected?: number }) {
  const { rows, lanes, open } = useGraph();
  const { DeleteIssue } = useCommands();
  const sidebar = selected !== undefined;
  return (
    <div
      className={cn(
        sidebar
          ? "no-scrollbar sticky top-4 max-h-[calc(100vh-6rem)] w-80 shrink-0 self-start overflow-y-auto"
          : "max-w-5xl flex-1",
      )}
    >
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
                  <>
                    <strong className="truncate font-medium">{issue.title || "New issue"}</strong>
                    {sidebar && issue.status !== "merged" && (
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        className="ml-auto opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                        aria-label="Delete issue"
                        title="Delete issue"
                        onClick={(event) => {
                          event.stopPropagation();
                          DeleteIssue({ issueNum: issue.issueNum });
                        }}
                      >
                        <Trash2Icon />
                      </Button>
                    )}
                  </>
                ) : row.kind === "commits" ? (
                  <span className="flex flex-1 items-center gap-3 text-xs text-muted-foreground/60">
                    <span className="h-px flex-1 bg-muted" />
                    {moreCommits(row.commits.length)}
                    <span className="h-px flex-1 bg-muted" />
                  </span>
                ) : (
                  <span className="truncate">{commit?.subject}</span>
                )}
              </li>
            );
          })}
        </ol>
      </section>
    </div>
  );
}
