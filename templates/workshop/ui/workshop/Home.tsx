import { useEffect } from "react";
import { useShallow } from "stelisjs/react";
import { Graph, ROW } from "./Graph.tsx";
import { graphRows, laneCount } from "./graph.ts";
import { useCommands, useStore } from "./store.ts";
import { statusLabel } from "./view.ts";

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
  return (
    <main className="home">
      <div className="toolbar">
        <button className="primary" onClick={NewTask}>
          New task
        </button>
      </div>
      <section className="graph" aria-label="Tasks and commits">
        <Graph rows={rows} lanes={lanes} />
        <ol style={{ paddingLeft: lanes * 20 }}>
          {rows.map((row) =>
            row.kind === "task" ? (
              <li
                key={row.key}
                className={`row task ${row.task.status}`}
                style={{ height: ROW }}
                onClick={() => SelectTask({ taskId: row.task.taskId })}
              >
                <strong>{row.task.title || "New task"}</strong>
                <span className={`status ${row.task.status}`}>{statusLabel(row.task)}</span>
                {row.task.branch && <code>{row.task.branch}</code>}
              </li>
            ) : (
              <li key={row.key} className="row commit" style={{ height: ROW }}>
                <code>{row.commit.sha.slice(0, 7)}</code>
                <span className="subject">{row.commit.subject}</span>
                <time dateTime={row.commit.at}>{row.commit.at.slice(0, 10)}</time>
              </li>
            ),
          )}
        </ol>
      </section>
    </main>
  );
}
