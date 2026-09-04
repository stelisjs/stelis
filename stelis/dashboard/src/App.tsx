// The dashboard: one projection over the log, three snapshots over HTTP, and the
// panels that read them. Everything the panels show is derived here or in
// `fold.ts`; no panel opens a connection of its own.

import { useMemo, useState } from "react";
import { useProjection } from "stelisjs/react";
import {
  emptyDashboard,
  foldDashboard,
  openAsks,
  tasksAwaitingAnswers,
  type DashboardState,
} from "./fold.ts";
import {
  useSnapshot,
  type CronHealth,
  type PipelineInstance,
  type SessionHealth,
} from "./api.ts";
import { Questions } from "./questions.tsx";
import { EventLog } from "./events.tsx";
import { Logs } from "./logs.tsx";
import { Schedules } from "./schedules.tsx";
import { Pipelines } from "./snapshots.tsx";
import { RunList } from "./runs.tsx";
import { Tasks } from "./tasks.tsx";

const TABS = ["tasks", "runs", "schedules", "questions", "pipelines", "logs", "events"] as const;

type Tab = (typeof TABS)[number];

export function App() {
  const { state, catchingUp } = useProjection<DashboardState>(foldDashboard, emptyDashboard, {
    kinds: ["event", "command"],
  });
  const eventCount = state.events.length;
  const pipelines = useSnapshot<{ pipelines: PipelineInstance[] }>("/api/pipelines", {
    pipelines: [],
  });
  const sessions = useSnapshot<{ sessions: SessionHealth[]; reopenable?: string[] }>(
    "/api/sessions",
    { sessions: [] },
  );
  const taskTypes = useSnapshot<{ taskTypes: string[] }>("/api/task-types", {
    taskTypes: [],
  });
  const crons = useSnapshot<{ crons: CronHealth[] }>("/api/crons", { crons: [] });

  const [tab, setTab] = useState<Tab>("tasks");
  // What the event log is filtered to. Set from here so a pipeline can link to
  // the events it produced.
  const [filter, setFilter] = useState("");
  const showEvents = (query: string) => {
    setFilter(query);
    setTab("events");
  };
  // And what the logs tab is filtered to, so a task can link to its own.
  const [logFilter, setLogFilter] = useState("");
  const showLogs = (taskId: string) => {
    setLogFilter(taskId);
    setTab("logs");
  };
  // And what the runs tab is narrowed to, so a task links to its runs.
  const [runFilter, setRunFilter] = useState("");
  const showRuns = (taskType: string) => {
    setRunFilter(taskType);
    setTab("runs");
  };

  const awaiting = useMemo(() => tasksAwaitingAnswers(state), [state]);
  const asks = useMemo(() => openAsks(state), [state]);

  return (
    <main>
      <nav>
        {TABS.map((name) => (
          <button
            key={name}
            data-testid={`tab-${name}`}
            className={name === tab ? "tab current" : "tab"}
            onClick={() => setTab(name)}
          >
            {name}
            {name === "questions" && asks.length > 0 ? <b> {asks.length}</b> : null}
          </button>
        ))}
        <span data-testid="status" className="status">
          {catchingUp ? "catching up…" : `${eventCount} events`}
        </span>
      </nav>

      {tab === "tasks" && (
        <Tasks
          state={state}
          taskTypes={taskTypes.value.taskTypes}
          crons={crons.value.crons}
          onShowRuns={showRuns}
        />
      )}
      {tab === "runs" && (
        <RunList
          state={state}
          awaiting={awaiting}
          pipelines={pipelines.value.pipelines}
          sessions={sessions.value.sessions}
          reopenable={sessions.value.reopenable ?? []}
          filter={runFilter}
          onFilter={setRunFilter}
          onShowEvents={showEvents}
          onShowLogs={showLogs}
        />
      )}
      {tab === "schedules" && (
        <Schedules snapshot={crons} state={state} onShowRuns={showRuns} />
      )}
      {tab === "questions" && <Questions state={state} asks={asks} />}
      {tab === "pipelines" && <Pipelines snapshot={pipelines} onShowEvents={showEvents} />}
      {tab === "logs" && <Logs state={state} filter={logFilter} onFilter={setLogFilter} />}
      {tab === "events" && <EventLog state={state} filter={filter} onFilter={setFilter} />}
    </main>
  );
}
