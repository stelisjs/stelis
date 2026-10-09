// The dashboard shares one projection over the Log. HTTP hooks supply runtime
// snapshots and recorded output, which are not part of that projection.

import { useState } from "react";
import { useProjection } from "stelisjs/react";
import { emptyDashboard, foldDashboard, type DashboardState } from "./fold.ts";
import { useSnapshot, type WorkflowSnapshot, type SessionHealth } from "./api.ts";
import { EventLog } from "./events.tsx";
import { Logs } from "./logs.tsx";
import { Workflows } from "./workflows.tsx";
import { RunList } from "./runs.tsx";
import { Timeline } from "./timeline.tsx";

const TABS = ["timeline", "runs", "workflows", "logs", "events"] as const;

type Tab = (typeof TABS)[number];

export function App() {
  const { state, catchingUp } = useProjection<DashboardState>(foldDashboard, emptyDashboard, {
    kinds: ["event", "command"],
  });
  const eventCount = state.events.length;
  const terminals = useSnapshot<{ terminals: SessionHealth[] }>("/api/terminals", {
    terminals: [],
  });
  const workflows = useSnapshot<WorkflowSnapshot>("/api/workflows", {
    definitions: [],
    workflows: [],
  });

  const [tab, setTab] = useState<Tab>("timeline");
  // What the event log is filtered to. Set from here so a run can link to the
  // events it produced.
  const [filter, setFilter] = useState("");
  const showEvents = (query: string) => {
    setFilter(query);
    setTab("events");
  };
  // And what the logs tab is filtered to, so a run can link to its own.
  const [logFilter, setLogFilter] = useState("");
  const showLogs = (runId: string) => {
    setLogFilter(runId);
    setTab("logs");
  };
  const [runFilter, setRunFilter] = useState("");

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
        <Timeline state={state} catchingUp={catchingUp} sessions={terminals.value.terminals} />
      )}
      {tab === "runs" && (
        <RunList
          state={state}
          sessions={terminals.value.terminals}
          filter={runFilter}
          onFilter={setRunFilter}
          onShowEvents={showEvents}
          onShowLogs={showLogs}
        />
      )}
      {tab === "workflows" && <Workflows snapshot={workflows} onShowEvents={showEvents} />}
      {tab === "logs" && <Logs state={state} filter={logFilter} onFilter={setLogFilter} />}
      {tab === "events" && <EventLog state={state} filter={filter} onFilter={setFilter} />}
    </main>
  );
}
