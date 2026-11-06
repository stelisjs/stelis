import { cn } from "cn";
import { useShallow } from "stelisjs/react";
import { Badge } from "./components/ui/badge.tsx";
import { Button } from "./components/ui/button.tsx";
import { Graph } from "./Graph.tsx";
import { graphRows, laneCount, LIST } from "./graph.ts";
import { useCommands, useStore } from "./store.ts";
import { StatusBadge } from "./TaskView.tsx";

export function Home() {
  const { tasks, repository } = useStore(
    useShallow((state) => ({ tasks: state.tasks, repository: state.repository })),
  );
  const { NewTask, SelectTask } = useCommands();
  const rows = graphRows({ tasks }, repository?.commits ?? []);
  const lanes = laneCount(rows);
  const select = (taskId: string) => SelectTask({ taskId });
  return (
    <main className="max-w-5xl px-6 py-4">
      <div className="mb-3">
        <Button onClick={NewTask}>New task</Button>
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
          onSelect={select}
        />
        <ol style={{ paddingLeft: lanes * LIST.lane + 8 }}>
          {rows.map((row) => {
            const { task } = row;
            const commit = row.kind === "commit" ? row.commit : undefined;
            return (
              <li
                key={row.key}
                className={cn(
                  "flex items-center gap-3 border-b border-muted py-0 pr-4 pl-3",
                  task ? "cursor-pointer hover:bg-muted/60" : "text-muted-foreground",
                )}
                style={{ height: LIST.row }}
                onClick={task ? () => select(task.taskId) : undefined}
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
                    {task.branch && (
                      <Badge variant="outline" className="font-mono">
                        {task.branch}
                      </Badge>
                    )}
                  </>
                ) : (
                  <span className="flex-1 truncate">{commit?.subject}</span>
                )}
                {commit && (
                  <time className="ml-auto text-xs text-muted-foreground" dateTime={commit.at}>
                    {commit.at.slice(0, 10)}
                  </time>
                )}
              </li>
            );
          })}
        </ol>
      </section>
    </main>
  );
}
