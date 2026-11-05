import { useEffect } from "react";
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
  const { LoadRepository, NewTask, SelectTask } = useCommands();
  useEffect(() => {
    LoadRepository();
  }, [LoadRepository]);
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
          {rows.map((row) => (
            <li
              key={row.key}
              className={
                row.kind === "task"
                  ? "flex cursor-pointer items-center gap-3 border-b border-muted py-0 pr-4 pl-3 hover:bg-muted/60"
                  : "flex items-center gap-3 border-b border-muted py-0 pr-4 pl-3 text-muted-foreground"
              }
              style={{ height: LIST.row }}
              onClick={row.kind === "task" ? () => select(row.task.taskId) : undefined}
            >
              {row.kind === "task" ? (
                <>
                  <strong className="font-medium">{row.task.title || "New task"}</strong>
                  <StatusBadge task={row.task} />
                  {row.task.branch && (
                    <Badge variant="outline" className="font-mono">
                      {row.task.branch}
                    </Badge>
                  )}
                </>
              ) : (
                <>
                  <code className="font-mono text-xs">{row.commit.sha.slice(0, 7)}</code>
                  <span className="flex-1 truncate">{row.commit.subject}</span>
                  <time className="text-xs" dateTime={row.commit.at}>
                    {row.commit.at.slice(0, 10)}
                  </time>
                </>
              )}
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}
