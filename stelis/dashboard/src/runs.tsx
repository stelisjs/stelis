// The run list: every workflow step and bot session as one flat table, in start
// order until a column header is clicked. A row opens into a card carrying its
// input and, once it is done, what it reported, plus the terminal stelis
// spawned for it. The events column counts what the run appended and opens the
// event log on it.

import { useMemo, useState } from "react";
import {
  getCoreRowModel,
  getExpandedRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import {
  BOT_SESSION_TASK_TYPE,
  isTerminal,
  SessionTerminal,
  WORKFLOW_STEP_TASK_TYPE,
  type TaskState,
} from "stelisjs/react";
import type { SessionHealth } from "./api.ts";
import { eventCountsByTask, listedTasks, type DashboardState } from "./fold.ts";
import { ReopenButton } from "./session-reopen.tsx";
import { LogText } from "./logs.tsx";
import { DataTable, useOneExpanded } from "./table.tsx";

const TERMINAL_LABELS: Record<string, string> = {
  [WORKFLOW_STEP_TASK_TYPE]: "workflow step",
  [BOT_SESSION_TASK_TYPE]: "bot session",
};

export interface RunListProps {
  state: DashboardState;
  // Live runs, for the terminal an expanded row renders.
  sessions: readonly SessionHealth[];
  // A task-type substring narrowing the table.
  filter: string;
  onFilter(filter: string): void;
  // Sends the event log to the run.
  onShowEvents(query: string): void;
  // Opens the logs tab on this run's recorded output.
  onShowLogs(taskId: string): void;
}

// A run and what the row shows beside it, which is what the columns sort on.
interface ListedRun {
  task: TaskState;
  events: number;
}

export function RunList({
  state,
  sessions,
  filter,
  onFilter,
  onShowEvents,
  onShowLogs,
}: RunListProps) {
  const query = filter.trim();
  const rows = useMemo<ListedRun[]>(() => {
    const events = eventCountsByTask(state);
    return listedTasks(state)
      .filter((task) => task.taskType.includes(query))
      .map((task) => ({
        task,
        events: events.get(task.taskId) ?? 0,
      }));
  }, [state, query]);

  const columns = useMemo<ColumnDef<ListedRun>[]>(
    () => [
      {
        id: "status",
        header: "status",
        accessorFn: ({ task }) => task.status,
        cell: ({ row }) => (
          <span className={`flag ${row.original.task.status}`}>{row.original.task.status}</span>
        ),
      },
      {
        id: "type",
        header: "task",
        accessorFn: ({ task }) => task.taskType,
        meta: { className: "type" },
      },
      {
        id: "events",
        header: "events",
        accessorFn: ({ events }) => events,
        cell: ({ row }) => {
          const { task, events } = row.original;
          if (events === 0) return 0;
          return (
            <button
              data-testid={`run-events-${task.taskId}`}
              onClick={(clicked) => {
                clicked.stopPropagation();
                onShowEvents(task.taskId);
              }}
            >
              {events}
            </button>
          );
        },
        meta: { className: "count" },
      },
      {
        id: "started",
        header: "started",
        accessorFn: ({ task }) => task.startedAt,
        cell: ({ row }) => row.original.task.startedAt.toLocaleString(),
      },
    ],
    [onShowEvents],
  );

  const [sorting, setSorting] = useState<SortingState>([]);
  const [expanded, onExpandedChange] = useOneExpanded();
  const table = useReactTable({
    data: rows,
    columns,
    getRowId: ({ task }) => task.taskId,
    state: { sorting, expanded },
    onSortingChange: setSorting,
    onExpandedChange,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getExpandedRowModel: getExpandedRowModel(),
  });

  return (
    <section data-testid="runs">
      <input
        className="filter"
        data-testid="run-filter"
        placeholder="filter by task type"
        value={filter}
        onChange={(event) => onFilter(event.target.value)}
      />
      {rows.length === 0 && (
        <p>
          {query === ""
            ? "No run yet. A workflow step or a bot session is what creates one."
            : `No run has a task type matching "${query}".`}
        </p>
      )}
      <DataTable
        table={table}
        testId={(row) => `run-row-${row.original.task.taskId}`}
        expanded={({ original: { task } }) => (
          <>
            <RecordedLog task={task} onShowLogs={onShowLogs} />
            <TaskCard task={task} />
            <Session task={task} session={sessions.find((s) => s.taskId === task.taskId)} />
          </>
        )}
      />
    </section>
  );
}

interface TaskCardProps {
  task: TaskState;
}

function TaskCard({ task }: TaskCardProps) {
  return (
    <article className="card" data-testid={`task-${task.taskId}`}>
      <header>
        <span className="type">{task.taskType}</span>
        <code className="id">{task.taskId}</code>
      </header>

      <Copyable label="input" text={JSON.stringify(task.input, null, 2)} />

      {task.data !== undefined && (
        <Copyable label="outcome" text={JSON.stringify(task.data, null, 2)} testId="outcome" />
      )}
    </article>
  );
}

// A block a human copies out: the button when the browser allows it, the text
// itself either way, because a dashboard that hides what it would copy is no use when
// the clipboard is unavailable, which it is over plain http on anything but
// localhost.
function Copyable({ label, text, testId }: { label: string; text: string; testId?: string }) {
  return (
    <details className="copyable">
      <summary>
        {label}
        <button
          className="copy"
          onClick={(clicked) => {
            // The button is inside the summary, so its click would fold the
            // block away as well.
            clicked.preventDefault();
            // A denied or unfocused clipboard is not worth an unhandled rejection;
            // the text below the summary is there to copy by hand either way.
            void navigator.clipboard?.writeText(text).catch(() => {});
          }}
        >
          copy
        </button>
      </summary>
      <pre data-testid={testId}>{text}</pre>
    </details>
  );
}

// Driven by the run snapshot rather than by the board: the terminal is gone after
// a restart even though the run is still in the log.
function Session({ task, session }: { task: TaskState; session?: SessionHealth }) {
  const label = TERMINAL_LABELS[task.taskType];
  const reopen =
    isTerminal(task.status) && session?.status !== "running" && session?.reopenable === true;

  if (session !== undefined) {
    return (
      <div className="session-terminal" data-testid={`session-${session.taskId}`}>
        <p>
          <span className={`flag ${session.status}`}>{session.status}</span> {label}
          {session.status === "exited" && session.exitCode !== undefined
            ? `, exit ${session.exitCode}`
            : null}
          {reopen && <ReopenButton taskId={task.taskId} />}
        </p>
        <SessionTerminal taskId={session.taskId} running={session.status === "running"} />
      </div>
    );
  }

  // The PTY is gone, dropped to make room or lost with the process that hosted
  // it, and what it wrote is in Postgres. Text where the terminal was; there is
  // nothing to type into.
  if (label === undefined) return null;
  return (
    <div data-testid={`session-log-${task.taskId}`}>
      <p>
        <span className="flag exited">recorded</span> {label}: output kept after the run
        {reopen && <ReopenButton taskId={task.taskId} />}
      </p>
      <LogText taskId={task.taskId} />
    </div>
  );
}

// The way into what a hosted run wrote: the log it left behind.
function RecordedLog({ task, onShowLogs }: { task: TaskState; onShowLogs(taskId: string): void }) {
  if (TERMINAL_LABELS[task.taskType] === undefined) return null;
  return (
    <p>
      <button data-testid="task-logs" className="session" onClick={() => onShowLogs(task.taskId)}>
        open recorded log
      </button>
    </p>
  );
}
