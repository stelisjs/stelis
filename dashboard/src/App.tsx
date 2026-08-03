// The dashboard: one projection over the log, two snapshots over HTTP, and the
// panels that read them. Everything the panels show is derived here or in
// `fold.ts` — no panel opens a connection of its own.

import { useMemo, useState } from "react";
import { useProjection } from "event-orchid/react";
import {
  emptyDashboard,
  foldDashboard,
  openAsks,
  tasksAwaitingAnswers,
  type DashboardState,
} from "./fold.ts";
import {
  useSnapshot,
  type FeederHealth,
  type PipelineInstance,
  type SessionHealth,
} from "./api.ts";
import { Questions } from "./questions.tsx";
import { EventLog } from "./events.tsx";
import { Logs } from "./logs.tsx";
import { Feeders, Pipelines } from "./snapshots.tsx";
import { TaskList } from "./tasks.tsx";

const TABS = ["tasks", "questions", "pipelines", "feeders", "logs", "events"] as const;

type Tab = (typeof TABS)[number];

export function App() {
  const { state, catchingUp } = useProjection<DashboardState>(foldDashboard, emptyDashboard);
  const eventCount = state.events.length;
  const pipelines = useSnapshot<{ pipelines: PipelineInstance[] }>("/api/pipelines", {
    pipelines: [],
  });
  const feeders = useSnapshot<{ feeders: FeederHealth[] }>("/api/feeders", { feeders: [] });
  const sessions = useSnapshot<{ sessions: SessionHealth[] }>("/api/sessions", {
    sessions: [],
  });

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
        <TaskList
          state={state}
          awaiting={awaiting}
          pipelines={pipelines.value.pipelines}
          sessions={sessions.value.sessions}
          onShowEvents={showEvents}
          onShowLogs={showLogs}
        />
      )}
      {tab === "questions" && <Questions state={state} asks={asks} />}
      {tab === "pipelines" && <Pipelines snapshot={pipelines} onShowEvents={showEvents} />}
      {tab === "feeders" && <Feeders snapshot={feeders} />}
      {tab === "logs" && <Logs state={state} filter={logFilter} onFilter={setLogFilter} />}
      {tab === "events" && <EventLog state={state} filter={filter} onFilter={setFilter} />}
    </main>
  );
}
