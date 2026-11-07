import { cn } from "cn";
import { PlusIcon } from "lucide-react";
import { Button } from "./components/ui/button.tsx";
import { Graph, useGraph } from "./Graph.tsx";
import { branchFrom, LIST, rowHeight } from "./graph.ts";
import { useCommands } from "./store.ts";
import { StatusBadge } from "./TaskView.tsx";
import { moreCommits } from "./view.ts";

export function Home() {
  const { NewTask } = useCommands();
  const { rows, lanes, open } = useGraph();
  return (
    <main className="max-w-5xl px-6 py-4">
      <div className="mb-3">
        <Button onClick={() => NewTask({})}>New task</Button>
      </div>
      <section
        className="relative overflow-hidden rounded-xl border bg-card"
        aria-label="Tasks and commits"
      >
        <Graph
          className="absolute top-0 left-2"
          rows={rows}
          lanes={lanes}
          metrics={LIST}
          onSelect={open}
        />
        <ol style={{ paddingLeft: lanes * LIST.lane + 8 }}>
          {rows.map((row, at) => {
            const { task } = row;
            const commit = row.kind === "commit" ? row.commit : undefined;
            const from = branchFrom(row);
            return (
              <li
                key={row.key}
                className={cn(
                  "group flex cursor-pointer items-center gap-3 border-muted py-0 pr-2 pl-3 hover:bg-muted/60",
                  row.kind !== "commits" && rows[at + 1]?.kind !== "commits" && "border-b",
                  (!task || task.status === "merged") && "text-muted-foreground",
                )}
                style={{ height: rowHeight(LIST, row) }}
                onClick={() => open(row)}
              >
                {commit && (
                  <code className="font-mono text-xs text-muted-foreground">
                    {commit.sha.slice(0, 7)}
                  </code>
                )}
                {task ? (
                  <>
                    <strong className="font-medium">{task.title || "New task"}</strong>
                    <StatusBadge task={task} />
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
                {from && (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    className="ml-auto opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                    aria-label="New subtask"
                    onClick={(event) => {
                      event.stopPropagation();
                      NewTask(from);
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
    </main>
  );
}
