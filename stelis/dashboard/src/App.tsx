// The dashboard shares one projection over the Log. HTTP hooks supply runtime
// snapshots and recorded output, which are not part of that projection.

import { useState } from "react";
import { useProjection } from "stelisjs/react";
import { emptyDashboard, foldDashboard, type DashboardState } from "./fold.ts";
import { useSnapshot, type CronHealth, type SessionHealth } from "./api.ts";
import { EventLog } from "./events.tsx";
import { Logs } from "./logs.tsx";
import { Schedules } from "./schedules.tsx";
import { RunList } from "./runs.tsx";
import { Timeline } from "./timeline.tsx";
import { Tasks } from "./tasks.tsx";

const TABS = ["timeline", "tasks", "runs", "schedules", "logs", "events"] as const;

type Tab = (typeof TABS)[number];

export function App() {
  const { state, catchingUp } = useProjection<DashboardState>(foldDashboard, emptyDashboard, {
    kinds: ["event", "command"],
  });
  const eventCount = state.events.length;
  const runs = useSnapshot<{ runs: SessionHealth[] }>("/api/runs", { runs: [] });
  const taskTypes = useSnapshot<{ taskTypes: string[] }>("/api/task-types", {
    taskTypes: [],
  });
  const crons = useSnapshot<{ crons: CronHealth[] }>("/api/crons", { crons: [] });

  const [tab, setTab] = useState<Tab>("timeline");
  // What the event log is filtered to. Set from here so a run can link to the
  // events it produced.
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
          </button>
        ))}
        <span data-testid="status" className="status">
          {catchingUp ? "catching up…" : `${eventCount} events`}
        </span>
      </nav>

      {tab === "timeline" && (
        <Timeline state={state} catchingUp={catchingUp} sessions={runs.value.runs} />
      )}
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
          sessions={runs.value.runs}
          filter={runFilter}
          onFilter={setRunFilter}
          onShowEvents={showEvents}
          onShowLogs={showLogs}
        />
      )}
      {tab === "schedules" && <Schedules snapshot={crons} state={state} onShowRuns={showRuns} />}
      {tab === "logs" && <Logs state={state} filter={logFilter} onFilter={setLogFilter} />}
      {tab === "events" && <EventLog state={state} filter={filter} onFilter={setFilter} />}
    </main>
  );
}
