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
  type LaunchHealth,
  type OrphanedOutcome,
  type PipelineInstance,
} from "./api.ts";
import { Questions } from "./questions.tsx";
import { EventLog } from "./events.tsx";
import { Launch } from "./launch.tsx";
import { Feeders, Pipelines } from "./snapshots.tsx";
import { TaskList } from "./tasks.tsx";

const TABS = ["tasks", "questions", "pipelines", "feeders", "launch", "events"] as const;

type Tab = (typeof TABS)[number];

export function App() {
  const { state, catchingUp } = useProjection<DashboardState>(foldDashboard, emptyDashboard);
  const eventCount = state.events.length;
  const pipelines = useSnapshot<{ pipelines: PipelineInstance[] }>("/api/pipelines", {
    pipelines: [],
  });
  const feeders = useSnapshot<{ feeders: FeederHealth[] }>("/api/feeders", { feeders: [] });
  const launch = useSnapshot<{ launch: LaunchHealth[] }>("/api/launch", { launch: [] });

  const [tab, setTab] = useState<Tab>("tasks");
  // Terminals connect a WebSocket and an xterm each, so nothing is opened until
  // the launch tab is first shown; from then on the panel stays mounted (hidden,
  // not unmounted) so its scrollback survives tab switches.
  const [launchVisited, setLaunchVisited] = useState(false);
  if (tab === "launch" && !launchVisited) setLaunchVisited(true);
  // Which launch entry's terminal is picked. Set from here so a task can link
  // to the session working it.
  const [launchEntry, setLaunchEntry] = useState<string>();
  const showSession = (entry: string) => {
    setLaunchEntry(entry);
    setTab("launch");
  };
  // What the event log is filtered to. Set from here so a pipeline can link to
  // the events it produced.
  const [filter, setFilter] = useState("");
  const showEvents = (query: string) => {
    setFilter(query);
    setTab("events");
  };

  const awaiting = useMemo(() => tasksAwaitingAnswers(state), [state]);
  const asks = useMemo(() => openAsks(state), [state]);
  const orphaned = useMemo(() => orphanedByTask(pipelines.value.pipelines), [pipelines.value]);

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
          orphaned={orphaned}
          pipelines={pipelines.value.pipelines}
          onShowEvents={showEvents}
          onShowSession={showSession}
        />
      )}
      {tab === "questions" && <Questions state={state} asks={asks} />}
      {tab === "pipelines" && <Pipelines snapshot={pipelines} onShowEvents={showEvents} />}
      {tab === "feeders" && <Feeders snapshot={feeders} />}
      {launchVisited && (
        <div style={{ display: tab === "launch" ? undefined : "none" }}>
          <Launch
            snapshot={launch}
            shown={tab === "launch"}
            selected={launchEntry}
            onSelect={setLaunchEntry}
          />
        </div>
      )}
      {tab === "events" && <EventLog state={state} filter={filter} onFilter={setFilter} />}
    </main>
  );
}

// taskId → the outcome of that task that reached no live instance. A pipeline
// keeps the work and says so; nothing re-delivers it, so the task list has to be
// where a human notices.
function orphanedByTask(pipelines: readonly PipelineInstance[]): Map<string, OrphanedOutcome> {
  const byTask = new Map<string, OrphanedOutcome>();
  for (const instance of pipelines) {
    for (const outcome of instance.orphanedOutcomes) {
      if (outcome.taskId !== undefined) byTask.set(outcome.taskId, outcome);
    }
  }
  return byTask;
}
